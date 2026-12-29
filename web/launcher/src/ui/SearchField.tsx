import type { Ref } from 'preact';

/** The search field of the app list and of search. `onGo`: Enter, or the keyboard's Go. */
export function SearchField({ inputRef, label, placeholder, value, onInput, onGo }: { inputRef: Ref<HTMLInputElement>; label: string; placeholder: string; value: string; onInput: (value: string) => void; onGo: () => void }) {
  return (
    <input
      ref={inputRef}
      class="search"
      type="search"
      dir="auto"
      aria-label={label}
      value={value}
      placeholder={placeholder}
      autocomplete="off"
      autocorrect="off"
      autocapitalize="off"
      spellcheck={false}
      enterKeyHint="go"
      onInput={event => onInput(event.currentTarget.value)}
      onKeyDown={event => event.key === 'Enter' && onGo()}
    />
  );
}
