import { useState, useEffect, useMemo, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Badge } from '@/components/ui/badge';
import { Settings, RotateCcw, Trophy, Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import FlashCard from '@/components/FlashCard';
import CategoryMosaic from '@/components/CategoryMosaic';
import HomeStats from '@/components/HomeStats';
import MissedWordPractice from '@/components/MissedWordPractice';
import SessionSizeDialog, { getSessionSizeLevels } from '@/components/SessionSizeDialog';
import { storage, Character, EMPTY_SESSION_STATS, type SessionStats } from '@/lib/storage';
import { flashcardLogic, StudySession, SessionSize } from '@/lib/flashcard-logic';
import { createSessionTracker, type SessionTracker } from '@/lib/session-tracker';
import { chineseCharactersError } from '@/lib/chinese';

export default function Index() {
  const [characters, setCharacters] = useState<Character[]>([]);
  const [session, setSession] = useState<StudySession | null>(null);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [showResults, setShowResults] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  // Category waiting for the user to pick a session size (dialog open while set)
  const [pendingCategory, setPendingCategory] = useState<string | null>(null);
  // Size of the current session, reused by "Study Again"
  const [sessionSize, setSessionSize] = useState<SessionSize>('all');
  // One word missed in the finished session, picked at random for the practice on the results screen
  const [practiceWord, setPracticeWord] = useState<Character | null>(null);
  // Streaks and recent sessions for the home stats (computed in the database)
  const [sessionStats, setSessionStats] = useState<SessionStats>(EMPTY_SESSION_STATS);
  // Records the current session in public.study_sessions
  const sessionTrackerRef = useRef<SessionTracker | null>(null);
  // Answers still being saved (saved in the background so the next card shows up right away)
  const pendingAnswersRef = useRef<Promise<void>[]>([]);

  useEffect(() => {
    const init = async () => {
      try {
        await storage.initializeSampleData();
        await Promise.all([loadCharacters(), loadSessionStats()]);
      } catch (error) {
        console.error('Failed to initialize:', error);
      } finally {
        setIsLoading(false);
      }
    };
    init();
  }, []);

  const loadCharacters = async () => {
    const allCharacters = await storage.getCharacters();
    setCharacters(allCharacters);
  };

  const loadSessionStats = async () => {
    setSessionStats(await storage.getStudySessionStats());
  };

  // Wait for the session's pending writes, then refresh the home stats.
  const refreshAfterSession = async () => {
    const tracker = sessionTrackerRef.current;
    const pendingAnswers = pendingAnswersRef.current;
    pendingAnswersRef.current = [];
    await Promise.allSettled([...pendingAnswers, tracker?.flush()]);
    // Only clear it if no new session ("Study Again") started meanwhile
    if (sessionTrackerRef.current === tracker) sessionTrackerRef.current = null;
    await Promise.all([loadCharacters(), loadSessionStats()]);
  };

  const startStudySession = async (category: string, size: SessionSize) => {
    setSelectedCategory(category);
    setSessionSize(size);
    const candidates = await storage.getStudySession(category);
    const studyCharacters = flashcardLogic.selectStudyCards(candidates, size);
    if (studyCharacters.length > 0) {
      const newSession = flashcardLogic.createSession(studyCharacters);
      sessionTrackerRef.current = createSessionTracker(category, studyCharacters.length);
      setSession(newSession);
      setShowResults(false);
      setPracticeWord(null);
    }
  };

  const handleCategoryClick = (category: string) => {
    const total = category === 'all' ? characters.length : characterCounts[category] ?? 0;
    // With 5 characters or fewer there is nothing to choose: study them all right away.
    if (getSessionSizeLevels(total).length === 1) {
      startStudySession(category, 'all');
      return;
    }
    setPendingCategory(category);
  };

  const handleSessionSizeConfirm = (size: SessionSize) => {
    if (!pendingCategory) return;
    const category = pendingCategory;
    setPendingCategory(null);
    startStudySession(category, size);
  };

  const handleAnswer = (isCorrect: boolean) => {
    if (!session) return;

    const currentCharacter = flashcardLogic.getCurrentCharacter(session);
    if (!currentCharacter) return;

    // Move on immediately; the answer is saved in the background.
    const updatedSession = flashcardLogic.recordAnswerAndNext(session, isCorrect);
    setSession(updatedSession);
    pendingAnswersRef.current.push(
      storage
        .recordAnswer(currentCharacter.id, isCorrect)
        .catch((error) => console.error('Failed to record answer:', error))
    );

    const completed = flashcardLogic.isSessionComplete(updatedSession);
    sessionTrackerRef.current?.record({
      cardsAnswered: updatedSession.currentIndex,
      correctCount: updatedSession.correctAnswers,
      completed,
    });

    if (completed) {
      // Only words written in Chinese characters (a few old entries may not be), so the sentence can use them
      const missed = updatedSession.missedCharacters.filter((c) => chineseCharactersError(c.chinese) === null);
      setPracticeWord(missed.length > 0 ? missed[Math.floor(Math.random() * missed.length)] : null);
      setShowResults(true);
      void refreshAfterSession(); // Waits for the pending answers, then refreshes characters and stats
    }
  };

  const resetSession = () => {
    setSession(null);
    setShowResults(false);
    void refreshAfterSession(); // Ending mid-session still counts the answered cards
  };

  // Derive categories from loaded characters
  const characterCounts = useMemo(
    () =>
      characters.reduce((acc, char) => {
        acc[char.category] = (acc[char.category] ?? 0) + 1;
        return acc;
      }, {} as Record<string, number>),
    [characters]
  );

  const currentCharacter = session ? flashcardLogic.getCurrentCharacter(session) : null;
  const stats = session ? flashcardLogic.getStats(session) : null;
  const progress = session ? flashcardLogic.getProgress(session) : 0;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center p-12">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  if (showResults && session) {
    const finalStats = flashcardLogic.getStats(session);
    return (
      <div className="px-4 py-6 md:p-6">
        <div className="max-w-2xl mx-auto">
          <Card className="text-center">
            <CardHeader className="pb-4">
              <div className="flex items-center justify-center gap-3">
                <div className="w-10 h-10 shrink-0 bg-green-100 rounded-full flex items-center justify-center">
                  <Trophy className="w-5 h-5 text-green-600" aria-hidden="true" />
                </div>
                <CardTitle className="text-2xl">Session Complete!</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid grid-cols-3 gap-2 sm:gap-4">
                <div className="bg-red-50 px-2 py-3 rounded-lg">
                  <div className="text-2xl font-bold text-red-600">{finalStats.incorrect}</div>
                  <div className="text-sm text-red-700">Incorrect</div>
                </div>
                <div className="bg-green-50 px-2 py-3 rounded-lg">
                  <div className="text-2xl font-bold text-green-600">{finalStats.correct}</div>
                  <div className="text-sm text-green-700">Correct</div>
                </div>
                <div className="bg-blue-50 px-2 py-3 rounded-lg">
                  <div className="text-2xl font-bold text-blue-600">{finalStats.accuracy}%</div>
                  <div className="text-sm text-blue-700">Accuracy</div>
                </div>
              </div>

              <div className="flex justify-center gap-3">
                <Button
                  onClick={() => startStudySession(selectedCategory, sessionSize)}
                  className="min-h-[44px] px-4 text-base"
                >
                  Study Again
                </Button>
                <Button variant="outline" onClick={resetSession} className="min-h-[44px] px-4 text-base">
                  Back to Menu
                </Button>
              </div>

              {practiceWord && <MissedWordPractice key={practiceWord.id} character={practiceWord} />}
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  if (session && currentCharacter) {
    return (
      // overflow-clip: a card swiped off-screen must not widen the page
      <div className="overflow-clip px-4 py-6 md:px-8">
        <div className="max-w-2xl mx-auto">
          {/* Progress header */}
          <div className="mb-6">
            <div className="flex justify-between items-center mb-2">
              <span className="text-sm font-medium">
                Card {stats?.completed || 0} of {stats?.total || 0}
              </span>
              <Badge variant="outline">
                {selectedCategory === 'all' ? 'All Categories' : selectedCategory}
              </Badge>
            </div>
            <Progress value={progress} className="w-full" />
          </div>

          {/* Current stats */}
          <div className="grid grid-cols-3 gap-4 mb-6">
            <Card className="text-center">
              <CardContent className="p-3">
                <div className="text-lg font-bold text-green-600">{stats?.correct || 0}</div>
                <div className="text-xs text-green-700">Correct</div>
              </CardContent>
            </Card>
            <Card className="text-center">
              <CardContent className="p-3">
                <div className="text-lg font-bold text-red-600">{stats?.incorrect || 0}</div>
                <div className="text-xs text-red-700">Incorrect</div>
              </CardContent>
            </Card>
            <Card className="text-center">
              <CardContent className="p-3">
                <div className="text-lg font-bold text-blue-600">{stats?.remaining || 0}</div>
                <div className="text-xs text-blue-700">Remaining</div>
              </CardContent>
            </Card>
          </div>

          {/* Flashcard */}
          <FlashCard
            key={currentCharacter.id}
            character={currentCharacter}
            nextCharacter={session.characters[session.currentIndex + 1] ?? null}
            onAnswer={handleAnswer}
          />

          {/* Back button */}
          <div className="text-center mt-6">
            <Button variant="outline" onClick={resetSession}>
              <RotateCcw className="mr-2" size={16} />
              End Session
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="overflow-x-hidden px-4 py-6 md:px-8">
      <div className="mx-auto w-full max-w-2xl">
        {/* Progress stats + vocabulary growth */}
        {characters.length > 0 && (
          <div className="mb-6">
            <HomeStats characters={characters} sessionStats={sessionStats} />
          </div>
        )}

        {/* Category cards */}
        {characters.length === 0 ? (
          <Card className="mb-6 text-center">
            <CardContent className="py-12">
              <p className="text-gray-600 mb-4">No characters available to study.</p>
              <Link to="/manage">
                <Button>
                  <Settings className="mr-2" size={20} />
                  Add Characters
                </Button>
              </Link>
            </CardContent>
          </Card>
        ) : (
          <CategoryMosaic counts={characterCounts} totalCount={characters.length} onSelect={handleCategoryClick} />
        )}
      </div>

      <SessionSizeDialog
        open={pendingCategory !== null}
        categoryLabel={pendingCategory === 'all' ? 'All Categories' : pendingCategory ?? ''}
        total={
          pendingCategory === 'all'
            ? characters.length
            : pendingCategory
              ? characterCounts[pendingCategory] ?? 0
              : 0
        }
        onOpenChange={(open) => {
          if (!open) setPendingCategory(null);
        }}
        onConfirm={handleSessionSizeConfirm}
      />
    </div>
  );
}