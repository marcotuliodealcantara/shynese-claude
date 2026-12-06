import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { RotateCcw, ThumbsUp, ThumbsDown } from 'lucide-react';
import SpeakButton from '@/components/SpeakButton';
import type { Character } from '@/lib/storage';
import { cn } from '@/lib/utils';

interface FlashCardProps {
  character: Character;
  /** Card waiting underneath: revealed (and grown to full size) while the top card is swiped away. */
  nextCharacter?: Character | null;
  onAnswer: (isCorrect: boolean) => void;
}

// --- Swipe tuning ---
const DRAG_SLOP = 6; // px a press must move before it becomes a drag (so taps on buttons still work)
const COMMIT_RATIO = 0.3; // dragging past 30% of the card width decides the answer
const FLICK_VELOCITY = 0.5; // px/ms (~500 px/s): a quick flick decides even when short...
const FLICK_MIN_DISTANCE = 24; // ...as long as the card actually moved
const VELOCITY_WINDOW = 90; // ms of pointer history used to measure the release speed
const MAX_ROTATION = 18; // deg of tilt when the card is dragged one full card width
const FLY_MIN_SPEED = 1.6; // px/ms: even a slow release leaves briskly
const PEEK_SCALE = 0.94; // card underneath: a bit smaller and lower...
const PEEK_OFFSET = 18; // ...px, growing into place as the top card leaves

type Direction = 1 | -1; // 1 = right (correct), -1 = left (incorrect)

interface Gesture {
  pointerId: number;
  originX: number; // pointer position for a card offset of (0, 0)
  originY: number;
  x: number; // current card offset
  y: number;
  dragging: boolean;
  tilt: Direction; // grabbed on the bottom half → tilts the other way, like a real card
  armed: boolean; // past the commit distance (for the haptic tick)
  samples: { t: number; x: number; y: number }[];
}

const cardTransform = (x: number, y: number, rotation: number) =>
  `translate3d(${x}px, ${y}px, 0) rotate(${rotation}deg)`;

const peekTransform = (progress: number) =>
  `translate3d(0, ${PEEK_OFFSET * (1 - progress)}px, 0) scale(${PEEK_SCALE + (1 - PEEK_SCALE) * progress})`;

// Snap-back easing: a slightly underdamped spring sampled into CSS linear() (a small, natural
// overshoot), with an ease-out-back fallback for browsers without linear() support.
const SPRING_DURATION = 520;
const SPRING_EASING = (() => {
  const fallback = 'cubic-bezier(0.34, 1.4, 0.64, 1)';
  if (typeof CSS === 'undefined' || !CSS.supports('animation-timing-function', 'linear(0, 1)')) return fallback;
  const damping = 0.62;
  const omega = 4 / (damping * (SPRING_DURATION / 1000)); // settles within the duration
  const omegaD = omega * Math.sqrt(1 - damping * damping);
  const points: string[] = [];
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * (SPRING_DURATION / 1000);
    const decay = Math.exp(-damping * omega * t);
    const value = 1 - decay * (Math.cos(omegaD * t) + ((damping * omega) / omegaD) * Math.sin(omegaD * t));
    points.push(i === steps ? '1' : value.toFixed(4));
  }
  return `linear(${points.join(', ')})`;
})();

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

// Animates one property from its current on-screen value to `to`, leaving `to` as the inline value.
function animateTo(el: HTMLElement | null, property: 'transform' | 'opacity', to: string, options: KeyframeAnimationOptions) {
  if (!el) return;
  const from = getComputedStyle(el)[property];
  el.getAnimations().forEach((animation) => animation.cancel());
  el.style[property] = to;
  el.animate([{ [property]: from }, { [property]: to }], options);
}

// Study flashcard with Tinder-style swiping: the card follows the finger 1:1 (direct style
// writes, no React re-render per frame), tilts, shows a Correct/Incorrect stamp, and on release
// either flies off at the finger's speed or springs back. The next card waits underneath and
// grows into place, so the deck never pauses. Answering with the buttons plays the same exit.
// The parent remounts this component per card (key = character id).
export default function FlashCard({ character, nextCharacter, onAnswer }: FlashCardProps) {
  const [isFlipped, setIsFlipped] = useState(false);
  const [flipAnimation, setFlipAnimation] = useState('');

  const cardRef = useRef<HTMLDivElement>(null); // draggable top card
  const nextRef = useRef<HTMLDivElement>(null); // card underneath
  const correctStampRef = useRef<HTMLDivElement>(null);
  const incorrectStampRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const leavingRef = useRef(false); // flying away: ignore input until the next card mounts
  const suppressClickRef = useRef(false);
  const lastTiltRef = useRef<Direction>(1);
  const aliveRef = useRef(true);
  const onAnswerRef = useRef(onAnswer);

  useLayoutEffect(() => {
    onAnswerRef.current = onAnswer;
  });

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const flip = (flipped: boolean) => {
    setIsFlipped(flipped);
    setFlipAnimation(flipped ? 'animate-bounce-shake' : 'animate-light-shake');
  };

  // Paints the drag state: card position/tilt, stamps and the card underneath.
  const paint = (x: number, y: number, tilt: Direction) => {
    const card = cardRef.current;
    if (!card) return;
    const width = card.offsetWidth || 1;
    card.style.transform = cardTransform(x, y, (x / width) * MAX_ROTATION * tilt);
    const progress = Math.min(1, Math.abs(x) / (width * COMMIT_RATIO));
    if (correctStampRef.current) correctStampRef.current.style.opacity = x > 0 ? String(progress) : '0';
    if (incorrectStampRef.current) incorrectStampRef.current.style.opacity = x < 0 ? String(progress) : '0';
    if (nextRef.current) nextRef.current.style.transform = peekTransform(progress);
  };

  const cancelAnimations = () => {
    [cardRef, nextRef, correctStampRef, incorrectStampRef].forEach((ref) =>
      ref.current?.getAnimations().forEach((animation) => animation.cancel())
    );
  };

  const flyAway = (direction: Direction, from: { x: number; y: number; tilt: Direction }, vx = 0, vy = 0) => {
    const card = cardRef.current;
    const stage = card?.parentElement;
    if (!card || !stage) return;
    leavingRef.current = true;

    const width = card.offsetWidth || 1;
    const rest = stage.getBoundingClientRect(); // the stack itself never moves
    // Far enough for the card's near edge (plus the tilted corners) to clear the screen.
    const exit = (direction > 0 ? window.innerWidth - rest.left : rest.right) + width * 0.3;
    const targetX = direction * exit;
    const fromButton = from.x === 0 && from.y === 0;
    const reduced = prefersReducedMotion();
    const speed = Math.max(Math.abs(vx), FLY_MIN_SPEED);
    const duration = reduced ? 160 : fromButton ? 380 : clamp(Math.abs(targetX - from.x) / speed, 180, 380);
    const targetY = from.y + clamp(vy, -1.5, 1.5) * duration * 0.6 + (fromButton ? -24 : 0);
    const rotation = (x: number) => (x / width) * MAX_ROTATION * from.tilt;

    cancelAnimations();
    const start = cardTransform(from.x, from.y, rotation(from.x));
    const end = cardTransform(targetX, targetY, rotation(targetX));
    card.style.transform = end;
    // Released mid-drag: start at the finger's speed (initial slope 1). From a button: accelerate away.
    const easing = fromButton ? 'cubic-bezier(0.5, 0, 0.75, 0.5)' : 'cubic-bezier(0.33, 0.33, 0.66, 1)';
    const exitAnimation = card.animate([{ transform: start }, { transform: end }], { duration, easing });

    animateTo(direction > 0 ? correctStampRef.current : incorrectStampRef.current, 'opacity', '1', { duration: 120 });
    animateTo(direction > 0 ? incorrectStampRef.current : correctStampRef.current, 'opacity', '0', { duration: 120 });
    animateTo(nextRef.current, 'transform', peekTransform(1), { duration, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });

    exitAnimation.finished.then(
      () => {
        if (aliveRef.current) onAnswerRef.current(direction > 0);
      },
      () => {} // cancelled (component unmounted)
    );
  };

  const snapBack = () => {
    const reduced = prefersReducedMotion();
    const options = { duration: reduced ? 150 : SPRING_DURATION, easing: reduced ? 'ease-out' : SPRING_EASING };
    animateTo(cardRef.current, 'transform', cardTransform(0, 0, 0), options);
    animateTo(nextRef.current, 'transform', peekTransform(0), options);
    animateTo(correctStampRef.current, 'opacity', '0', { duration: 150 });
    animateTo(incorrectStampRef.current, 'opacity', '0', { duration: 150 });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const card = cardRef.current;
    // Swiping is only possible once the answer is showing (back side).
    if (!card || !isFlipped || leavingRef.current || gestureRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    // Grabbed while still springing back: continue from where the card is right now.
    const matrix = new DOMMatrixReadOnly(getComputedStyle(card).transform);
    const x = matrix.m41;
    const y = matrix.m42;
    const moving = Math.abs(x) > 0.5 || Math.abs(y) > 0.5;
    cancelAnimations();

    const rect = card.getBoundingClientRect();
    const tilt: Direction = moving ? lastTiltRef.current : e.clientY > rect.top + rect.height / 2 ? -1 : 1;
    lastTiltRef.current = tilt;
    gestureRef.current = {
      pointerId: e.pointerId,
      originX: e.clientX - x,
      originY: e.clientY - y,
      x,
      y,
      dragging: moving,
      tilt,
      armed: false,
      samples: [{ t: e.timeStamp, x: e.clientX, y: e.clientY }],
    };
    if (moving) {
      card.setPointerCapture(e.pointerId);
      paint(x, y, tilt);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    const card = cardRef.current;
    if (!gesture || !card || e.pointerId !== gesture.pointerId) return;

    const x = e.clientX - gesture.originX;
    const y = e.clientY - gesture.originY;
    if (!gesture.dragging) {
      if (Math.hypot(x, y) < DRAG_SLOP) return;
      gesture.dragging = true;
      card.setPointerCapture(e.pointerId);
    }

    gesture.x = x;
    gesture.y = y;
    gesture.samples.push({ t: e.timeStamp, x: e.clientX, y: e.clientY });
    while (gesture.samples.length > 2 && e.timeStamp - gesture.samples[0].t > VELOCITY_WINDOW) {
      gesture.samples.shift();
    }
    paint(x, y, gesture.tilt);

    // Light haptic tick when the release would count as an answer (Android; ignored elsewhere).
    const armed = Math.abs(x) >= card.offsetWidth * COMMIT_RATIO;
    if (armed && !gesture.armed) navigator.vibrate?.(8);
    gesture.armed = armed;
  };

  const endGesture = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const gesture = gestureRef.current;
    const card = cardRef.current;
    if (!gesture || !card || e.pointerId !== gesture.pointerId) return;
    gestureRef.current = null;
    if (!gesture.dragging) return; // a plain tap: let the click through

    // A drag must never also click a button under the finger.
    suppressClickRef.current = true;
    setTimeout(() => {
      suppressClickRef.current = false;
    }, 0);

    // Release velocity from the last few pointer samples (0 if the finger rested before lifting).
    const recent = gesture.samples.filter((sample) => e.timeStamp - sample.t <= VELOCITY_WINDOW);
    let vx = 0;
    let vy = 0;
    if (recent.length >= 2) {
      const first = recent[0];
      const last = recent[recent.length - 1];
      const dt = last.t - first.t;
      if (dt > 0) {
        vx = (last.x - first.x) / dt;
        vy = (last.y - first.y) / dt;
      }
    }

    let direction: Direction | 0 = 0;
    if (!cancelled && gesture.x !== 0) {
      const side: Direction = gesture.x > 0 ? 1 : -1;
      const fast = Math.abs(vx) >= FLICK_VELOCITY;
      const outward = Math.sign(vx) === side;
      if (fast && outward && Math.abs(gesture.x) >= FLICK_MIN_DISTANCE) direction = side;
      // Past the line counts, unless the card is being flicked back toward the center.
      else if (Math.abs(gesture.x) >= card.offsetWidth * COMMIT_RATIO && !(fast && !outward)) direction = side;
    }

    if (direction) flyAway(direction, gesture, vx, vy);
    else snapBack();
  };

  const answerWithButton = (isCorrect: boolean) => {
    if (leavingRef.current || gestureRef.current) return;
    flyAway(isCorrect ? 1 : -1, { x: 0, y: 0, tilt: 1 });
  };

  return (
    <div className="relative mx-auto w-full max-w-md">
      {/* Card stack */}
      <div className="relative mb-5">
        {nextCharacter && (
          <div
            ref={nextRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 origin-center"
            style={{ transform: peekTransform(0) }}
          >
            <Card className="bg-white">
              <CardContent className="flex min-h-[340px] flex-col items-center justify-center p-6">
                <div className="text-6xl font-bold text-gray-800">{nextCharacter.chinese}</div>
                <div className="invisible mt-8 h-10" />
              </CardContent>
            </Card>
          </div>
        )}

        {/* Top card: the wrapper moves, the inner card keeps its flip animation separate */}
        <div
          ref={cardRef}
          className={cn(
            'relative z-10 select-none will-change-transform',
            isFlipped && 'cursor-grab touch-pan-y active:cursor-grabbing'
          )}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(e) => endGesture(e, false)}
          onPointerCancel={(e) => endGesture(e, true)}
          onClickCapture={(e) => {
            if (suppressClickRef.current) {
              e.stopPropagation();
              e.preventDefault();
            }
          }}
        >
          <Card
            className={cn('relative overflow-hidden shadow-md', isFlipped ? 'bg-blue-50' : 'bg-white', flipAnimation)}
            onAnimationEnd={(e) => {
              if (e.target === e.currentTarget) setFlipAnimation('');
            }}
          >
            {/* Swipe stamps (opacity driven by the drag) */}
            <div
              ref={correctStampRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-20 rounded-lg border-2 border-green-500 bg-green-500/10 opacity-0"
            >
              <div className="absolute left-4 top-5 -rotate-12 rounded-md border-[3px] border-green-500 bg-white/80 px-2.5 py-0.5 text-xl font-extrabold uppercase tracking-widest text-green-600">
                Correct
              </div>
            </div>
            <div
              ref={incorrectStampRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-20 rounded-lg border-2 border-red-500 bg-red-500/10 opacity-0"
            >
              <div className="absolute right-4 top-5 rotate-12 rounded-md border-[3px] border-red-500 bg-white/80 px-2.5 py-0.5 text-xl font-extrabold uppercase tracking-widest text-red-600">
                Incorrect
              </div>
            </div>

            <CardContent className="flex min-h-[340px] flex-col items-center justify-center p-6 text-center">
              {!isFlipped ? (
                // Front: the word only
                <>
                  <div className="text-6xl font-bold text-gray-800">{character.chinese}</div>
                  <Button variant="outline" onClick={() => flip(true)} className="mt-8 min-h-[44px]">
                    Show Answer
                  </Button>
                </>
              ) : (
                // Back: pinyin, meaning and the answer buttons
                <div className="flex w-full flex-col items-center gap-4">
                  <div className="text-4xl font-bold text-gray-800">{character.chinese}</div>
                  {/* Pinyin with the pronunciation button (a mirrored spacer keeps the pinyin centered) */}
                  <div className="flex items-center justify-center gap-1">
                    <span aria-hidden="true" className="w-11 shrink-0" />
                    <div className="text-2xl font-medium text-blue-600">{character.pinyin}</div>
                    <SpeakButton text={character.chinese} />
                  </div>
                  <div className="break-words text-xl leading-relaxed text-gray-700">{character.english}</div>
                  <div className="text-sm uppercase tracking-wide text-gray-500">{character.category}</div>

                  <div className="mt-2 flex justify-center gap-3">
                    <Button
                      variant="outline"
                      onClick={() => answerWithButton(false)}
                      className="min-h-[44px] gap-1.5 border-red-500 !bg-transparent px-4 text-base text-red-500 hover:!bg-red-50 hover:text-red-600"
                    >
                      <ThumbsDown size={18} />
                      Incorrect
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => answerWithButton(true)}
                      className="min-h-[44px] gap-1.5 border-green-500 !bg-transparent px-4 text-base text-green-600 hover:!bg-green-50 hover:text-green-700"
                    >
                      <ThumbsUp size={18} />
                      Correct
                    </Button>
                  </div>
                </div>
              )}

              {/* Back to the question side */}
              <Button
                variant="ghost"
                size="icon"
                onClick={() => flip(false)}
                aria-label="Show question side"
                className="absolute right-2 top-2 z-30 h-11 w-11"
              >
                <RotateCcw size={16} />
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>

      <p className="text-center text-sm leading-relaxed text-gray-500">
        {isFlipped
          ? "Swipe right if you knew it, left if you didn't — or use the buttons"
          : 'Tap Show Answer, then swipe or use the buttons'}
      </p>
    </div>
  );
}
