import { json } from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";
import { requestAPI } from "../lib/api.server";
import ProfileCard from "../member/ProfileCard";
import "../member/profile.css";
const noCache = {
  "Cache-Control": "private, no-store",
  Vary: "Cookie",
  "Referrer-Policy": "no-referrer",
};
export const headers = () => noCache;
export const meta = () => [
  { title: "个人主页 · 江西 AI 圈" },
  { name: "robots", content: "noindex,nofollow,noarchive" },
];
const privateKeys = [
  "nickname",
  "avatarPreset",
  "hometown",
  "school",
  "otherRole",
  "introduction",
  "wechat",
  "phone",
];
export async function loader({ params, context }) {
  const id = params.publicId;
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
      id || ""
    )
  )
    return json({ profile: null }, { status: 404, headers: noCache });
  const res = await requestAPI(
    "/api/public/profiles/" + encodeURIComponent(id),
    {
      headers: { Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    },
    context
  ).catch(() => null);
  if (res?.status === 404)
    return json({ profile: null }, { status: 404, headers: noCache });
  if (!res?.ok)
    throw new Response("个人主页暂时不可用。", {
      status: 503,
      headers: noCache,
    });
  const { profile } = await res.json();
  if (!profile || profile.publicId !== id)
    throw new Response("个人主页暂时不可用。", {
      status: 503,
      headers: noCache,
    });
  const safe = Object.fromEntries(
    privateKeys
      .filter((k) => typeof profile[k] === "string")
      .map((k) => [k, profile[k]])
  );
  if (Array.isArray(profile.roles))
    safe.roles = profile.roles.filter((v) => typeof v === "string");
  return json({ profile: safe }, { headers: noCache });
}
export default function PublicProfile() {
  const { profile } = useLoaderData();
  return (
    <main className="mp-public" id="main-content">
      {!profile ? (
        <div className="mp-public-missing">
          <h1>找不到这个个人主页</h1>
          <p>该主页可能尚未公开，或者已被撤回。</p>
          <a href="/">返回社区首页</a>
        </div>
      ) : (
        <>
          <h1 className="sr-only">个人主页</h1>
          <ProfileCard profile={profile} publicView />
          <p className="mp-public-note">
            本页由社区成员自行选择公开内容。<a href="/">了解江西 AI 圈 ↗</a>
          </p>
        </>
      )}
    </main>
  );
}
