const TOKEN = /(#[\p{L}\p{N}_]{2,40}|@[a-zA-Z0-9_]{3,24})/gu;

export function RichText({ text, onHashtag, onMention, className = '' }) {
  if (!text) return null;
  const parts = String(text).split(TOKEN);
  return (
    <span className={className}>
      {parts.map((part, index) => {
        if (!part) return null;
        if (part.startsWith('#')) {
          return (
            <button
              type="button"
              key={`${part}-${index}`}
              className="rich-tag"
              onClick={(event) => {
                event.stopPropagation();
                onHashtag?.(part.slice(1));
              }}
            >
              {part}
            </button>
          );
        }
        if (part.startsWith('@')) {
          return (
            <button
              type="button"
              key={`${part}-${index}`}
              className="rich-mention"
              onClick={(event) => {
                event.stopPropagation();
                onMention?.(part.slice(1));
              }}
            >
              {part}
            </button>
          );
        }
        return <span key={`text-${index}`}>{part}</span>;
      })}
    </span>
  );
}
