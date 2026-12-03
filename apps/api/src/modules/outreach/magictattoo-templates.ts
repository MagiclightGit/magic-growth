import type {
  MagicTattooTemplateId,
  OutreachMailTemplate,
} from '@guangmo/contracts';

const templates: readonly {
  id: MagicTattooTemplateId;
  name: string;
  description: string;
  subject: string;
  html: string;
}[] = [
  {
    id: 'partnership',
    name: '合作咨询',
    description:
      '介绍 Tattoo Preview 与 Videos，询问合作方式、报价与 Media Kit',
    subject: 'Partnership inquiry for your tattoo business | MagicTattoo',
    html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Partnership inquiry for your tattoo business | MagicTattoo</title></head>
<body style="margin:0;padding:0;background-color:#FFFFFF;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#FFFFFF"><tr><td align="center" style="padding:22px 0;">
<!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" align="center"><tr><td><![endif]-->
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" align="center" bgcolor="#FFFFFF" style="max-width:600px;background-color:#F3E2D1;"><tr><td bgcolor="#FFFFFF" style="padding:17px 24px 15px;border-top:3px solid #B5485D;font-family:Arial,Helvetica,sans-serif;color:#171717;"><img src="https://magictattoo.ai/easyads/assets/magictattoo-logo-header-spaced.png" width="178" height="42" alt="MagicTattoo.ai" style="display:block;width:178px;height:42px;border:0;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;color:#171717;"></td></tr><tr><td bgcolor="#F3E2D1" align="left" style="font-family:Arial,Helvetica,sans-serif;color:#171717;font-size:16px;line-height:25px;padding:24px 24px 26px;">
<p style="margin:0 0 17px;font-weight:bold;">Hi [Name],</p>
<p style="margin:0 0 17px;">I’m Gigi from MagicTattoo. We came across your tattoo work on social media and were impressed by the quality and consistency of your work.</p>
<p style="margin:0 0 17px;">MagicTattoo helps tattoo artists communicate design ideas with clients by showing how a tattoo could look on their skin before booking. It also helps artists showcase their work on social media without spending time editing videos.</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 15px;"><tr><td style="font-family:Arial,Helvetica,sans-serif;color:#171717;font-size:16px;line-height:25px;border-left:2px solid #C8A492;padding:0 0 0 12px;"><strong>Tattoo Preview:</strong> Upload a tattoo design and a body photo to preview how the design could look on the skin. Adjust its placement and size to discuss the result with your client.<br><br><strong>Tattoo Videos:</strong> Turn your tattoo artwork into professional-looking showcase videos with one click, and share them on social media so more people can discover your work.</td></tr></table>
<p style="margin:0 0 17px;">We’d love to explore a paid partnership with you. We’ll provide access and credits so you can try both features with your own designs, then discuss a collaboration format that fits your work and audience.</p>
<p style="margin:0 0 17px;">Would you be open to discussing it? If so, could you share your usual partnership formats and rates? If you have a media kit, feel free to send that too.</p>
<p style="margin:0 0 17px;">You can take a look at MagicTattoo here: <a href="https://magictattoo.ai/" style="color:#873448;text-decoration:underline;font-weight:bold;overflow-wrap:anywhere;">https://magictattoo.ai/</a></p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-top:1px solid #C8A492;"><tr><td style="font-family:Arial,Helvetica,sans-serif;color:#171717;font-size:16px;line-height:25px;padding-top:17px;">Best,<br>Gigi<br><a href="https://m.me/61591809937360" style="color:#873448;text-decoration:underline;font-weight:bold;overflow-wrap:anywhere;">Chat with Gigi</a><br>MagicTattoo</td></tr></table>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`,
  },
  {
    id: 'sponsorship',
    name: '视频赞助',
    description: '邀请制作展示工具工作流的 Reel / 短视频，询问视频报价与均播',
    subject: 'Sponsorship inquiry for your tattoo content | MagicTattoo',
    html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sponsorship inquiry for your tattoo content | MagicTattoo</title></head>
<body style="margin:0;padding:0;background-color:#FFFFFF;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#FFFFFF"><tr><td align="center" style="padding:22px 0;">
<!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" align="center"><tr><td><![endif]-->
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" align="center" bgcolor="#FFFFFF" style="max-width:600px;background-color:#F3E2D1;"><tr><td bgcolor="#FFFFFF" style="padding:17px 24px 15px;border-top:3px solid #B5485D;font-family:Arial,Helvetica,sans-serif;color:#171717;"><img src="https://magictattoo.ai/easyads/assets/magictattoo-logo-header-spaced.png" width="178" height="42" alt="MagicTattoo.ai" style="display:block;width:178px;height:42px;border:0;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;color:#171717;"></td></tr><tr><td bgcolor="#F3E2D1" align="left" style="font-family:Arial,Helvetica,sans-serif;color:#171717;font-size:16px;line-height:25px;padding:24px 24px 26px;">
<p style="margin:0 0 17px;font-weight:bold;">Hi [Name],</p>
<p style="margin:0 0 17px;">I’m Gigi from MagicTattoo. We came across your tattoo work on social media and were impressed by the quality and consistency of your work.</p>
<p style="margin:0 0 17px;">MagicTattoo helps tattoo artists show clients how a design could look on their skin before booking. It also helps turn their tattoo work into videos that more people can discover on social media.</p>
<p style="margin:0 0 17px;"><strong>Tattoo Preview:</strong> Upload a tattoo design and a body photo to preview how the design could look on the skin. Adjust its placement and size to discuss the result with your client.</p>
<p style="margin:0 0 17px;"><strong>Tattoo Videos:</strong> Turn your tattoo artwork into professional-looking showcase videos with one click, and share them on social media so more people can discover your work.</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 15px;"><tr><td style="font-family:Arial,Helvetica,sans-serif;color:#171717;font-size:16px;line-height:25px;border-left:2px solid #B5485D;padding:0 0 0 12px;">We’d like to sponsor a video that shows how you would use one or both features in your own tattoo workflow. It could be a Reel, a client preview demonstration, or another video format that suits your audience. We’ll provide access and credits so you can test the tools first.</td></tr></table>
<p style="margin:0 0 17px;">Would you be interested? If so, could you share your rates for a Reel or other video formats, along with your average views and main audience locations?</p>
<p style="margin:0 0 17px;">You can see MagicTattoo here: <a href="https://magictattoo.ai/" style="color:#873448;text-decoration:underline;font-weight:bold;overflow-wrap:anywhere;">https://magictattoo.ai/</a></p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-top:1px solid #C8A492;"><tr><td style="font-family:Arial,Helvetica,sans-serif;color:#171717;font-size:16px;line-height:25px;padding-top:17px;">Best,<br>Gigi<br><a href="https://m.me/61591809937360" style="color:#873448;text-decoration:underline;font-weight:bold;overflow-wrap:anywhere;">Chat with Gigi</a><br>MagicTattoo</td></tr></table>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`,
  },
  {
    id: 'general',
    name: '通用合作',
    description:
      '详细介绍两大 AI 功能并赠送免费积分，招募纹身师/工作室/行业伙伴',
    subject: 'Collaboration Opportunity with MagicTattoo',
    html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Collaboration Opportunity with MagicTattoo</title></head>
<body style="margin:0;padding:0;background-color:#FFFFFF;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#FFFFFF"><tr><td align="center" style="padding:22px 0;">
<!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" align="center"><tr><td><![endif]-->
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" align="center" bgcolor="#FFFFFF" style="max-width:600px;background-color:#F3E2D1;"><tr><td bgcolor="#FFFFFF" style="padding:17px 24px 15px;border-top:3px solid #B5485D;font-family:Arial,Helvetica,sans-serif;color:#171717;"><img src="https://magictattoo.ai/easyads/assets/magictattoo-logo-header-spaced.png" width="178" height="42" alt="MagicTattoo.ai" style="display:block;width:178px;height:42px;border:0;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;color:#171717;"></td></tr><tr><td bgcolor="#F3E2D1" align="left" style="font-family:Arial,Helvetica,sans-serif;color:#171717;font-size:16px;line-height:25px;padding:24px 24px 26px;">
<p style="margin:0 0 17px;font-weight:bold;">Hi [Name]!</p>
<p style="margin:0 0 17px;">I'm Gigi from MagicTattoo. I’d love to explore a collaboration with you.</p>
<p style="margin:0 0 17px;">I'd love to introduce MagicTattoo, an AI-powered tattoo tool designed for tattoo artists and professionals in the tattoo industry.</p>
<p style="margin:0 0 17px;">It offers two main features:</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 15px;"><tr><td style="font-family:Arial,Helvetica,sans-serif;color:#171717;font-size:16px;line-height:25px;border-left:2px solid #C8A492;padding:0 0 0 12px;"><strong>1. AI Tattoo Preview</strong><br>Upload a tattoo design and a body photo to preview how the tattoo could look on the skin. You can adjust its placement and size.</td></tr></table>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 15px;"><tr><td style="font-family:Arial,Helvetica,sans-serif;color:#171717;font-size:16px;line-height:25px;border-left:2px solid #C8A492;padding:0 0 0 12px;"><strong>2. Tattoo Showcase Video</strong><br>Turn an existing tattoo result image into a short showcase video, making it easy to present your tattoo work and share it on social media.</td></tr></table>
<p style="margin:0 0 17px;">You can check it out and sign up here:<br><a href="https://magictattoo.ai/create" style="color:#873448;text-decoration:underline;font-weight:bold;overflow-wrap:anywhere;">https://magictattoo.ai/create</a></p>
<p style="margin:0 0 17px;">We'd love to offer you free credits to explore both features! Simply sign up and send us the email address associated with your account, and we'll add the credits for you.</p>
<p style="margin:0 0 17px;">We're also actively looking for partners for paid collaborations. We'd love to explore potential partnerships with tattoo artists, tattoo studios, tattoo schools, equipment suppliers, and other professionals in the tattoo industry.</p>
<p style="margin:0 0 17px;">If you're interested, we'd love to learn more about:</p>
<ul style="margin:0 0 15px;padding-left:23px;"><li style="padding-bottom:4px;">Your audience demographics and location.</li><li style="padding-bottom:4px;">Your average video views and engagement.</li><li style="padding-bottom:4px;">Your previous brand partnerships or sponsored content.</li><li style="padding-bottom:4px;">Your rates for sponsored posts or promotional videos.</li></ul>
<p style="margin:0 0 17px;">Feel free to share your media kit or recent analytics screenshots if available.</p>
<p style="margin:0 0 17px;">Would you be interested in trying MagicTattoo and exploring a potential paid collaboration with us?</p>
<p style="margin:0 0 17px;">Looking forward to hearing from you!</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-top:1px solid #C8A492;"><tr><td style="font-family:Arial,Helvetica,sans-serif;color:#171717;font-size:16px;line-height:25px;padding-top:17px;">Best,<br>Gigi<br><a href="https://m.me/61591809937360" style="color:#873448;text-decoration:underline;font-weight:bold;overflow-wrap:anywhere;">Chat with Gigi</a><br>MagicTattoo</td></tr></table>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`,
  },
  {
    id: 'paid',
    name: '付费合作',
    description:
      '赠送免费试用积分，直接列出 Reels / TikTok / Story 付费推广报价需求',
    subject: 'Paid Collaboration Opportunity with MagicTattoo',
    html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Paid Collaboration Opportunity with MagicTattoo</title></head>
<body style="margin:0;padding:0;background-color:#FFFFFF;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#FFFFFF"><tr><td align="center" style="padding:22px 0;">
<!--[if mso]><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" align="center"><tr><td><![endif]-->
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" align="center" bgcolor="#FFFFFF" style="max-width:600px;background-color:#F3E2D1;"><tr><td bgcolor="#FFFFFF" style="padding:17px 24px 15px;border-top:3px solid #B5485D;font-family:Arial,Helvetica,sans-serif;color:#171717;"><img src="https://magictattoo.ai/easyads/assets/magictattoo-logo-header-spaced.png" width="178" height="42" alt="MagicTattoo.ai" style="display:block;width:178px;height:42px;border:0;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;color:#171717;"></td></tr><tr><td bgcolor="#F3E2D1" align="left" style="font-family:Arial,Helvetica,sans-serif;color:#171717;font-size:16px;line-height:25px;padding:24px 24px 26px;">
<p style="margin:0 0 17px;font-weight:bold;">Hi [Name],</p>
<p style="margin:0 0 17px;">I came across your tattoo work on social media and wanted to reach out about a potential partnership.</p>
<p style="margin:0 0 17px;">I'm Gigi from MagicTattoo. We offer two AI-powered tools designed for tattoo professionals:</p>
<ul style="margin:0 0 15px;padding-left:23px;"><li style="padding-bottom:4px;"><strong>Tattoo Preview:</strong> Upload an existing design and a body photo to preview how the tattoo would look on the skin.</li><li style="padding-bottom:4px;"><strong>Tattoo Video:</strong> Turn tattoo artwork or reference images into short showcase videos for social media.</li></ul>
<p style="margin:0 0 17px;">You can check it out here:<br><a href="https://magictattoo.ai/create" style="color:#873448;text-decoration:underline;font-weight:bold;overflow-wrap:anywhere;">https://magictattoo.ai/create</a></p>
<p style="margin:0 0 17px;">We'd be happy to provide free credits so you can try both features. Just sign up and send us your registration email, and we'll top up your account.</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 15px;"><tr><td style="font-family:Arial,Helvetica,sans-serif;color:#171717;font-size:16px;line-height:25px;border-left:2px solid #B5485D;padding:0 0 0 12px;">We're also actively looking for paid collaboration partners. If you're open to working with us, could you share your rates for:</td></tr></table>
<ul style="margin:0 0 15px;padding-left:23px;"><li style="padding-bottom:4px;">Sponsored Instagram Reels or TikTok videos</li><li style="padding-bottom:4px;">Instagram Story promotions</li><li style="padding-bottom:4px;">Video and Story packages</li></ul>
<p style="margin:0 0 17px;">If available, we'd also appreciate your average video views, audience demographics, and media kit.</p>
<p style="margin:0 0 17px;">Would you be open to discussing a paid partnership?</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-top:1px solid #C8A492;"><tr><td style="font-family:Arial,Helvetica,sans-serif;color:#171717;font-size:16px;line-height:25px;padding-top:17px;">Best,<br>Gigi<br><a href="https://m.me/61591809937360" style="color:#873448;text-decoration:underline;font-weight:bold;overflow-wrap:anywhere;">Chat with Gigi</a><br>MagicTattoo</td></tr></table>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`,
  },
];

function formatTemplate(
  template: (typeof templates)[number],
  name: string,
): OutreachMailTemplate {
  const recipient = name.trim() || 'there';
  const body = template.html
    .split(/<body[^>]*>/i)[1]!
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(
      /<a href="([^"]+)"[^>]*>(.*?)<\/a>/g,
      (_, url: string, label: string) =>
        url === label ? url : `${label} (${url})`,
    )
    .replace(/<li[^>]*>/g, '• ')
    .replace(/<br\s*\/?>|<\/li>/gi, '\n')
    .replace(/<\/p>|<\/table>|<\/ul>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .replace('[Name]', () => recipient);
  const htmlName = recipient
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  return {
    id: template.id,
    name: template.name,
    description: template.description,
    subject: template.subject,
    body,
    html: template.html.replace('[Name]', () => htmlName),
  };
}

export function pickMagicTattooTemplateId(key: string): MagicTattooTemplateId {
  const slot = Number.parseInt(key.slice(-1), 16) % templates.length;
  return templates[slot]!.id;
}

export function listMagicTattooTemplates(name: string): OutreachMailTemplate[] {
  return templates.map((template) => formatTemplate(template, name));
}

export function renderMagicTattooTemplate(
  key: string,
  name: string,
  templateId?: MagicTattooTemplateId,
) {
  const chosenId = templateId ?? pickMagicTattooTemplateId(key);
  const template =
    templates.find((item) => item.id === chosenId) ?? templates[0]!;
  const formatted = formatTemplate(template, name);
  return {
    templateId: formatted.id,
    name: formatted.name,
    description: formatted.description,
    subject: formatted.subject,
    body: formatted.body,
    html: formatted.html,
  };
}
