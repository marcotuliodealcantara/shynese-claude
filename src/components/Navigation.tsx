import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { useAuth } from '@/lib/auth-context';
import { User, LogOut, Library, Menu, MessageCircle } from 'lucide-react';

export function Navigation() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  const close = () => setOpen(false);

  const handleSignOut = async () => {
    close();
    await signOut();
    navigate('/auth');
  };

  return (
    <nav className="shrink-0 bg-white/80 backdrop-blur-sm border-b border-gray-200 px-4 md:px-6 py-2">
      <div className="max-w-6xl mx-auto grid grid-cols-[1fr_auto_1fr] items-center">
        {/* Chat with the tutor (left) */}
        <div className="flex justify-start">
          {user && (
            <Button asChild variant="ghost" size="icon" className="min-h-[44px] min-w-[44px] [&_svg]:size-6">
              <Link to="/chat" aria-label="Chat with your tutor">
                <MessageCircle className="text-indigo-600" />
              </Link>
            </Button>
          )}
        </div>

        {/* Branding (center) */}
        <Link to="/" className="text-2xl font-bold bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent py-2">
          Yici
        </Link>

        {/* Desktop nav */}
        <div className="hidden sm:flex items-center justify-end gap-4">
          {user ? (
            <>
              <Link to="/manage">
                <Button variant="ghost" size="sm">
                  <Library className="w-4 h-4 mr-2" />
                  Characters
                </Button>
              </Link>
              <Link to="/account">
                <Button variant="ghost" size="sm">
                  <User className="w-4 h-4 mr-2" />
                  {user.user_metadata?.name || user.email}
                </Button>
              </Link>
              <Button variant="outline" size="sm" onClick={signOut}>
                <LogOut className="w-4 h-4 mr-2" />
                Logout
              </Button>
            </>
          ) : (
            <>
              <Link to="/auth">
                <Button variant="ghost" size="sm">Log In</Button>
              </Link>
              <Link to="/auth">
                <Button size="sm">Get Started</Button>
              </Link>
            </>
          )}
        </div>

        {/* Mobile hamburger (right) */}
        <div className="sm:hidden flex justify-end">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="min-h-[44px] min-w-[44px] [&_svg]:size-6" aria-label="Open menu">
                <Menu />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-64 pt-10">
              <div className="flex flex-col gap-2">
                {user ? (
                  <>
                    <div className="px-3 py-2 text-sm text-gray-500 truncate">
                      {user.user_metadata?.name || user.email}
                    </div>
                    <Link to="/chat" onClick={close}>
                      <Button variant="ghost" className="w-full justify-start min-h-[44px]">
                        <MessageCircle className="w-4 h-4 mr-2" />
                        Chat
                      </Button>
                    </Link>
                    <Link to="/manage" onClick={close}>
                      <Button variant="ghost" className="w-full justify-start min-h-[44px]">
                        <Library className="w-4 h-4 mr-2" />
                        Characters
                      </Button>
                    </Link>
                    <Link to="/account" onClick={close}>
                      <Button variant="ghost" className="w-full justify-start min-h-[44px]">
                        <User className="w-4 h-4 mr-2" />
                        Account
                      </Button>
                    </Link>
                    <Button
                      variant="outline"
                      className="w-full justify-start min-h-[44px]"
                      onClick={handleSignOut}
                    >
                      <LogOut className="w-4 h-4 mr-2" />
                      Logout
                    </Button>
                  </>
                ) : (
                  <>
                    <Link to="/auth" onClick={close}>
                      <Button variant="ghost" className="w-full justify-start min-h-[44px]">
                        Log In
                      </Button>
                    </Link>
                    <Link to="/auth" onClick={close}>
                      <Button className="w-full min-h-[44px]">
                        Get Started
                      </Button>
                    </Link>
                  </>
                )}
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </nav>
  );
}
