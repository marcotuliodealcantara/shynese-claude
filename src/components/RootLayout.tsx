import { Navigation } from './Navigation';
import { FloatingAddCharacterButton } from './FloatingAddCharacterButton';

interface RootLayoutProps {
  children: React.ReactNode;
  // Page fills exactly the viewport below the header and scrolls inside itself (the chat).
  // No floating "+" button there: it would sit on top of the message box.
  fullHeight?: boolean;
}

export function RootLayout({ children, fullHeight = false }: RootLayoutProps) {
  if (fullHeight) {
    return (
      <div className="h-[100dvh] flex flex-col overflow-hidden bg-gradient-to-br from-blue-50 to-indigo-100">
        <Navigation />
        <div className="flex-1 min-h-0 flex flex-col">{children}</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100">
      <Navigation />
      <div className="pt-4">
        {children}
      </div>
      <FloatingAddCharacterButton />
    </div>
  );
}
