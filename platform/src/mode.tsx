import { useEffect, useState } from 'react';
import { Icon } from './components.js';

export type ColorMode = 'system' | 'light' | 'dark';
const key = 'hacktrail-mode';
const query = '(prefers-color-scheme: dark)';

function savedMode(): ColorMode {
  try {
    const value = localStorage.getItem(key);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

/** Mirrors public/theme-init.js: sets data-theme for explicit choices and .dark when dark applies. */
export function applyMode(mode: ColorMode) {
  const root = document.documentElement;
  if (mode === 'system') delete root.dataset.theme;
  else root.dataset.theme = mode;
  const dark = mode === 'dark' || (mode === 'system' && matchMedia(query).matches);
  root.classList.toggle('dark', dark);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', dark ? '#0c1118' : '#172738');
}

export function useColorMode() {
  const [mode, setMode] = useState<ColorMode>(savedMode);
  useEffect(() => {
    applyMode(mode);
    try {
      if (mode === 'system') localStorage.removeItem(key);
      else localStorage.setItem(key, mode);
    } catch {
      // The choice still applies for this visit.
    }
    if (mode !== 'system') return;
    const media = matchMedia(query);
    const change = () => applyMode('system');
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, [mode]);
  return [mode, setMode] as const;
}

const options: { mode: ColorMode; label: string; icon: 'monitor' | 'sun' | 'moon' }[] = [
  { mode: 'system', label: 'Auto', icon: 'monitor' },
  { mode: 'light', label: 'Light', icon: 'sun' },
  { mode: 'dark', label: 'Dark', icon: 'moon' },
];

export function ModeSwitch({ floating = false }: { floating?: boolean }) {
  const [mode, setMode] = useColorMode();
  return (
    <div
      className={'mode-switch' + (floating ? ' floating-mode' : '')}
      role="group"
      aria-label="Color mode"
    >
      {options.map((option) => (
        <button
          key={option.mode}
          type="button"
          aria-pressed={mode === option.mode}
          title={option.mode === 'system' ? 'Match your device' : option.label + ' mode'}
          onClick={() => setMode(option.mode)}
        >
          <Icon name={option.icon} width={14} height={14} />
          {option.label}
        </button>
      ))}
    </div>
  );
}
