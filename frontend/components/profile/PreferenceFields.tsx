// Language and maturity pickers, shared by "Add profile" and "Edit profile".
export const LANGUAGES = ["English", "Hindi", "Telugu", "Tamil", "Malayalam", "Kannada", "Korean", "Japanese", "Spanish", "French"];
export const MATURITY_OPTIONS = [
  { value: "All", label: "No limit" },
  { value: "7+", label: "Up to 7+" },
  { value: "13+", label: "Up to 13+" },
  { value: "16+", label: "Up to 16+" },
  { value: "18+", label: "Up to 18+" },
];

export type Preferences = { isKids: boolean; language: string; maturityLevel: string };

const select = "mt-1 w-full rounded border border-white/30 bg-[#181818] px-3 py-2 text-sm text-white focus:border-white focus:outline-none";

export default function PreferenceFields({ value, onChange }: { value: Preferences; onChange: (next: Preferences) => void }) {
  // Keep a language saved earlier that is not in the list.
  const languages = LANGUAGES.includes(value.language) ? LANGUAGES : [value.language, ...LANGUAGES];
  return (
    <>
      <label className="flex cursor-pointer items-center gap-2 text-sm text-white/70">
        <input
          type="checkbox"
          checked={value.isKids}
          onChange={(e) => onChange({ ...value, isKids: e.target.checked, maturityLevel: e.target.checked ? "7+" : "All" })}
          className="accent-blue-600"
        />
        Kids profile
      </label>
      <label className="block text-sm text-white/70">
        Preferred language
        <select value={value.language} onChange={(e) => onChange({ ...value, language: e.target.value })} className={select}>
          {languages.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
      </label>
      <label className="block text-sm text-white/70">
        Maturity rating
        <select value={value.maturityLevel} disabled={value.isKids} onChange={(e) => onChange({ ...value, maturityLevel: e.target.value })} className={`${select} disabled:opacity-50`}>
          {MATURITY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
    </>
  );
}
