import MemberAvatar from "../components/MemberAvatar";
import { ROLES } from "../onboarding/model.mjs";
import Icon from "../components/Icon";
const roleLabels = Object.fromEntries(
  ROLES.map(([key, label]) => [key, label])
);
export const visibleLabels = {
  nickname: "称呼 / 昵称",
  avatar: "头像",
  hometown: "家乡",
  roles: "当前身份",
  school: "院校",
  otherRole: "其他身份",
  introduction: "自我介绍",
  wechat: "微信号",
  phone: "手机号",
};
export function previewProjection(profile, prefs) {
  // The preview is explicitly private and only mirrors currently saved consent;
  // the real public route never uses the private session/profile.
  if (!profile || !prefs) return {};
  const result = {};
  for (const key of Object.keys(visibleLabels)) {
    if (!prefs.visibility[key]) continue;
    if (key === "avatar") result.avatarPreset = prefs.avatarPreset;
    else if (key === "wechat" || key === "phone") {
      if (profile.contactType === key) result[key] = profile.contactValue;
    } else result[key] = profile[key];
  }
  return result;
}
export default function ProfileCard({ profile, publicView = false }) {
  const items = [
    ["hometown", "map-pin"],
    ["roles", "briefcase"],
    ["school", "graduation-cap"],
    ["otherRole", "user"],
    ["wechat", "message-circle"],
    ["phone", "message-circle"],
  ];
  return (
    <article className="mp-card">
      <div className="mp-card-hero">
        <div className="mp-card-avatar">
          {profile.avatarPreset ? (
            <MemberAvatar preset={profile.avatarPreset} size={86} />
          ) : (
            <Icon name="user" />
          )}
        </div>
        <div>
          <p>{publicView ? "江西 AI 圈 · 个人主页" : "个人主页预览"}</p>
          <h2>{profile.nickname || "社区成员"}</h2>
          {profile.roles?.length > 0 && (
            <div className="mp-badges">
              {profile.roles
                .filter((k) => roleLabels[k])
                .map((k) => (
                  <span key={k}>{roleLabels[k]}</span>
                ))}
            </div>
          )}
        </div>
      </div>
      {items.some(
        ([k]) => k !== "roles" && typeof profile[k] === "string" && profile[k]
      ) && (
        <dl className="mp-facts">
          {items
            .filter(
              ([k]) =>
                k !== "roles" && typeof profile[k] === "string" && profile[k]
            )
            .map(([k, icon]) => (
              <div key={k}>
                <dt>
                  <Icon name={icon} />
                  {visibleLabels[k]}
                </dt>
                <dd>{profile[k]}</dd>
              </div>
            ))}
        </dl>
      )}
      {profile.introduction && (
        <div className="mp-bio">
          <h3>关于我</h3>
          <p>{profile.introduction}</p>
        </div>
      )}
    </article>
  );
}
