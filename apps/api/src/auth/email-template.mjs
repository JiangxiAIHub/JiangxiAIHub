// Email clients may strip <style>; the base layout, contrast and type are all inline.
// Only generated digits and a numeric lifetime can enter the markup. No recipient data,
// remote resources or verification links are needed to sign in.
export function renderLoginCodeEmail(code, minutes) {
  if (typeof code !== "string" || code.length !== 6 || !/^[0-9]+$/.test(code))
    throw new TypeError("Expected a six-digit login code");
  if (!Number.isSafeInteger(minutes) || minutes < 1)
    throw new TypeError("Expected a positive whole-minute lifetime");

  const instruction = "返回江西 AI 圈登录页，输入下方验证码。";
  const expiry = `自申请起 ${minutes} 分钟内有效。`;
  const caution = "请勿将验证码告诉他人。若非本人操作，忽略这封邮件即可。";
  const text = `江西 AI 圈 · 登录验证码\n\n${instruction}\n\n${code}\n${expiry}\n\n${caution}`;
  const html = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>江西 AI 圈 · 登录验证码</title>
<style>
@media (prefers-color-scheme:dark){
 .canvas{background-color:#101b23!important}.sheet{background-color:#182831!important;border-color:#35505b!important}
 .ink{color:#ecf4f7!important}.quiet{color:#b9cbd1!important}.rule{border-color:#35505b!important}
 .code-box{background-color:#1d3540!important;border-color:#76c5ce!important}
 .digits{color:#effafc!important}.eyebrow{color:#99d6dd!important}
}
@media only screen and (max-width:480px){.gutter{padding:20px 10px!important}.inset{padding:24px 18px!important}}
</style></head>
<body class="canvas" style="margin:0;padding:0;background-color:#eef3f5;color:#173342;-webkit-text-size-adjust:100%">
<div aria-hidden="true" style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all">请在登录页输入验证码，${minutes} 分钟内有效。</div>
<table role="presentation" class="canvas" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#eef3f5" style="width:100%;background-color:#eef3f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei','PingFang SC',Arial,sans-serif">
<tr><td class="gutter" align="center" valign="top" style="padding:40px 16px">
<!--[if mso]><table role="presentation" align="center" width="560" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="sheet" align="center" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:560px;background-color:#ffffff;border:1px solid #d1e0e5;border-radius:12px;border-spacing:0">
<tr><td class="inset" align="left" style="padding:30px 36px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
<tr><td class="rule" style="border-bottom:1px solid #dce6ea;padding:0 0 20px">
<p class="ink" style="margin:0;color:#163e50;font-size:18px;line-height:26px;font-weight:700">江西 AI 圈</p>
<p class="eyebrow" lang="en" style="margin:2px 0 0;color:#426575;font:600 10px/16px Arial,sans-serif;letter-spacing:1.7px">JIANGXI AI HUB</p>
</td></tr>
<tr><td style="padding:26px 0 20px">
<h1 class="ink" style="margin:0;color:#163342;font-size:26px;line-height:36px;font-weight:700">登录验证码</h1>
<p class="quiet" style="margin:8px 0 0;color:#456170;font-size:15px;line-height:24px">${instruction}</p>
</td></tr>
<tr><td class="code-box" bgcolor="#eaf4f5" style="background-color:#eaf4f5;border-left:3px solid #297584;padding:17px 16px 16px">
<p class="digits" dir="ltr" style="margin:0;color:#123c4d;font-family:Consolas,Menlo,'Courier New',monospace;font-size:36px;line-height:44px;font-weight:700;letter-spacing:3px;white-space:nowrap">${code}</p>
<p class="quiet" style="margin:4px 0 0;color:#456170;font-size:13px;line-height:21px">${expiry}</p>
</td></tr>
<tr><td style="padding:21px 0 0">
<p class="quiet" style="margin:0;color:#456170;font-size:13px;line-height:22px">${caution}</p>
</td></tr></table></td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
  return { text, html };
}
