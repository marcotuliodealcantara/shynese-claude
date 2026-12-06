// "The tutor is typing…" bubble: three bouncing dots on the tutor's side.
export default function TypingIndicator() {
  return (
    <div className="flex justify-start" role="status" aria-label="The tutor is typing">
      <div className="flex items-center gap-1.5 rounded-2xl rounded-bl-md bg-white px-4 py-3.5 shadow-sm">
        {[0, 150, 300].map((delay) => (
          <span
            key={delay}
            className="h-2 w-2 rounded-full bg-indigo-400 animate-bounce"
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
      </div>
    </div>
  );
}
