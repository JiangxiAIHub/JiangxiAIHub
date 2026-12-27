// Twelve original, bounded vector presets. Nothing from a profile is rendered
// as markup, CSS or an external URL. The server chooses a stable first preset.
const palettes = [
  ["#e1eff9", "#f7f3ed", "#a6c5dd", "#d998bb", "云朵"],
  ["#f4e3cd", "#e1a470", "#b96d4a", "#db938c", "橘糖"],
  ["#dceee2", "#e5e0d4", "#83ad9b", "#e4a6a2", "薄荷"],
  ["#e9e2ff", "#cbb8e7", "#9a78cc", "#e49fc2", "芋圆"],
  ["#f9dfe8", "#fdf4e3", "#d9a9bc", "#e69ba8", "奶莓"],
  ["#dce7ec", "#606f82", "#9eaab7", "#d99da0", "雨点"],
  ["#f5e0d4", "#eec2aa", "#af775a", "#d67e8f", "桃桃"],
  ["#e3e8fa", "#f8f8ff", "#9ca8dc", "#da9dc5", "星星"],
  ["#eaf0cd", "#c1b78e", "#8b9976", "#dd9da5", "小麦"],
  ["#d5e9ee", "#8dbebd", "#5b999b", "#e5a9b3", "海盐"],
  ["#f2e2c7", "#fef9ef", "#d9ad69", "#dd989c", "布丁"],
  ["#e5dfe8", "#676273", "#a19baa", "#dda0c1", "月光"],
];
export const avatarChoices = palettes.map((row, i) => ({
  preset: "cloud-cat-" + String(i + 1).padStart(2, "0"),
  label: row[4],
}));
export function MemberAvatar({ preset, size = 36, className = "" }) {
  const index = avatarChoices.findIndex((item) => item.preset === preset);
  const i = index < 0 ? 0 : index;
  const [bg, fur, mark, blush] = palettes[i];
  const ink = [5, 11].includes(i) ? "#f4e7da" : "#334653";
  return (
    <svg
      data-avatar-preset={avatarChoices[i].preset}
      aria-hidden="true"
      focusable="false"
      className={"jx-member-avatar " + className}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      style={{ display: "block", flex: "none", borderRadius: "50%" }}
    >
      <circle cx="32" cy="32" r="32" fill={bg} />
      {i % 4 === 0 ? (
        <path
          d="M9 13h6m-3-3v6M49 10h6m-3-3v6"
          stroke={mark}
          strokeWidth="2"
          strokeLinecap="round"
        />
      ) : i % 4 === 1 ? (
        <>
          <circle cx="10" cy="13" r="2" fill={mark} />
          <circle cx="54" cy="10" r="2.5" fill={mark} />
        </>
      ) : i % 4 === 2 ? (
        <>
          <path
            d="m10 10 2 4 4 .5-3 2.5.8 4-3.8-2-3.6 2 .6-4-3-2.5 4-.5z"
            fill={mark}
          />
        </>
      ) : (
        <path d="M52 8c-7 2-5 9 2 10-6 5-13-3-8-8 2-2 4-2 6-2z" fill={mark} />
      )}
      <path
        d="M12 30 12 13q1-3 4-1l12 9q4-1 8 0l12-9q4-2 4 2v16q5 6 4 13-1 14-24 14T8 43q-1-7 4-13"
        fill={fur}
        stroke={mark}
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="m16 17 7 6-7 5zm32 0-7 6 7 5z" fill={blush} opacity=".85" />
      {i % 3 === 0 ? (
        <path
          d="M23 21q3 0 6-1l-3 10zm11-1 7 1-3 9z"
          fill={mark}
          opacity=".75"
        />
      ) : i % 3 === 1 ? (
        <path d="M37 22q13 1 15 14-10 2-14-3z" fill={mark} opacity=".65" />
      ) : (
        <path d="M13 35q9-10 17-13l-6 13z" fill={mark} opacity=".65" />
      )}
      <ellipse cx="18" cy="44" rx="4" ry="2.2" fill={blush} opacity=".85" />
      <ellipse cx="46" cy="44" rx="4" ry="2.2" fill={blush} opacity=".85" />
      {i % 4 === 3 ? (
        <path
          d="M20 38q4-6 8 0m8 0q4-6 8 0"
          stroke={ink}
          strokeWidth="2.2"
          fill="none"
          strokeLinecap="round"
        />
      ) : (
        <>
          <ellipse cx="23" cy="37" rx="2.1" ry="2.7" fill={ink} />
          <ellipse cx="41" cy="37" rx="2.1" ry="2.7" fill={ink} />
          {i % 4 === 1 && (
            <>
              <circle cx="23.6" cy="36" r=".8" fill="#fff" />
              <circle cx="41.6" cy="36" r=".8" fill="#fff" />
            </>
          )}
        </>
      )}
      <path d="M29.5 41h5L32 44z" fill={ink} strokeLinejoin="round" />
      <path
        d="M32 44q-2 5-6 2m6-2q2 5 6 2"
        fill="none"
        stroke={ink}
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      {i % 3 === 2 && <path d="m23 55 9-4 9 4-9 4z" fill={blush} />}
    </svg>
  );
}
export default MemberAvatar;
