import { useState, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ArrowLeft, Plus, Search, Loader2 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import CharacterForm from '@/components/CharacterForm';
import CharacterCard from '@/components/CharacterCard';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { storage, Character, type CharacterInput } from '@/lib/storage';

// Cards rendered per batch; more are added as the user scrolls to the end of the list.
const PAGE_SIZE = 60;

export default function ManageCharacters() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [characters, setCharacters] = useState<Character[]>([]);
  const [filteredCharacters, setFilteredCharacters] = useState<Character[]>([]);
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [editingCharacter, setEditingCharacter] = useState<Character | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const loadMoreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (searchParams.get('add') === '1') {
      setShowForm(true);
      setEditingCharacter(null);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    loadCharacters();
  }, []);

  useEffect(() => {
    filterCharacters();
  }, [characters, selectedCategory, searchTerm]);

  // New search/filter → start again from the first batch
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [selectedCategory, searchTerm]);

  // Load the next batch when the sentinel below the grid comes into view
  const hasMore = visibleCount < filteredCharacters.length;
  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (!sentinel || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) setVisibleCount((count) => count + PAGE_SIZE);
      },
      { rootMargin: '600px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, visibleCount]);

  const loadCharacters = async () => {
    setIsLoading(true);
    try {
      const allCharacters = await storage.getCharacters();
      setCharacters(allCharacters);
    } catch (error) {
      console.error('Failed to load characters:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const filterCharacters = () => {
    let filtered = characters;

    // Filter by category
    if (selectedCategory !== 'all') {
      filtered = filtered.filter(char => char.category === selectedCategory);
    }

    // Filter by search term
    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      filtered = filtered.filter(char =>
        char.chinese.toLowerCase().includes(term) ||
        char.pinyin.toLowerCase().includes(term) ||
        char.english.toLowerCase().includes(term) ||
        char.category.toLowerCase().includes(term)
      );
    }

    setFilteredCharacters(filtered);
  };

  const handleSaveCharacter = async (characterData: CharacterInput) => {
    try {
      if (editingCharacter) {
        await storage.updateCharacter(editingCharacter.id, characterData);
      } else {
        await storage.addCharacter(characterData);
      }
      
      await loadCharacters();
      setShowForm(false);
      setEditingCharacter(null);
    } catch (error) {
      console.error('Failed to save character:', error);
    }
  };

  const handleEditCharacter = (character: Character) => {
    setEditingCharacter(character);
    setShowForm(true);
  };

  const handleDeleteCharacter = async (id: string) => {
    if (confirm('Are you sure you want to delete this character?')) {
      try {
        await storage.deleteCharacter(id);
        await loadCharacters();
      } catch (error) {
        console.error('Failed to delete character:', error);
      }
    }
  };

  const handleCancelForm = () => {
    setShowForm(false);
    setEditingCharacter(null);
  };

  // Derive categories from loaded characters
  const categories = [...new Set(characters.map(char => char.category))].sort();
  
  const characterCounts = categories.reduce((acc, category) => {
    acc[category] = characters.filter(char => char.category === category).length;
    return acc;
  }, {} as Record<string, number>);

  if (showForm) {
    return (
      <div className="p-6">
        <div className="max-w-2xl mx-auto">
          <div className="mb-6">
            <Link to="/">
              <Button variant="outline" size="icon">
                <ArrowLeft size={20} />
              </Button>
            </Link>
          </div>
          
          <CharacterForm
            character={editingCharacter || undefined}
            onSave={handleSaveCharacter}
            onCancel={handleCancelForm}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="overflow-x-hidden px-4 py-6 md:px-8">
      <div className="max-w-6xl mx-auto">
        {/* Header (adding characters is done with the floating + button) */}
        <h1 className="mb-6 text-center text-3xl font-bold bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent">
          Manage Characters
        </h1>

        {/* Filters and search */}
        <div className="flex flex-col sm:flex-row gap-3 mb-6">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <Input
              placeholder="Search characters, pinyin, english..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-10 min-h-[44px]"
            />
          </div>
          <Select value={selectedCategory} onValueChange={setSelectedCategory}>
            <SelectTrigger className="w-full sm:w-[180px] min-h-[44px]">
              <SelectValue placeholder="Category" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All ({characters.length})</SelectItem>
              {categories.map((category) => (
                <SelectItem key={category} value={category}>
                  {category} ({characterCounts[category] || 0})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Results summary */}
        <div className="mb-4 text-sm text-gray-600">
          Showing {filteredCharacters.length} of {characters.length} characters
        </div>

        {/* Characters grid */}
        {isLoading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
          </div>
        ) : filteredCharacters.length === 0 ? (
          <Card>
            <CardContent className="text-center py-12">
              <div className="text-gray-500 mb-4">
                {characters.length === 0 ? 'No characters found. Add your first character!' : 'No characters match your search criteria.'}
              </div>
              {characters.length === 0 && (
                <Button onClick={() => setShowForm(true)}>
                  <Plus className="mr-2" size={16} />
                  Add First Character
                </Button>
              )}
            </CardContent>
          </Card>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-6 lg:grid-cols-3">
              {filteredCharacters.slice(0, visibleCount).map((character) => (
                <CharacterCard
                  key={character.id}
                  character={character}
                  onEdit={handleEditCharacter}
                  onDelete={handleDeleteCharacter}
                />
              ))}
            </div>
            {hasMore && (
              <div ref={loadMoreRef} className="flex justify-center py-6">
                <Button variant="outline" className="min-h-[44px]" onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}>
                  Show more ({filteredCharacters.length - visibleCount} left)
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}