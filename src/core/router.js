
async function activateAddedGroup(update,env){
 const event=update.my_chat_member;
 if(!event?.chat || !event.new_chat_member?.user?.is_bot) return false;
 const chat=event.chat, status=event.new_chat_member.status;
 if(!["member","administrator"].includes(status)) return true;
 const id=String(chat.id);
 await env.DB.prepare("INSERT INTO groups(chat_id,title) VALUES(?,?) ON CONFLICT(chat_id) DO UPDATE SET title=excluded.title,updated_at=datetime('now')").bind(id,chat.title||"كروب").run();
 await env.DB.prepare("INSERT INTO group_settings(chat_id,protection_enabled,welcome_enabled) VALUES(?,1,1) ON CONFLICT(chat_id) DO UPDATE SET protection_enabled=1,welcome_enabled=1,updated_at=datetime('now')").bind(id).run();
 const defaults={enabled:true,anti_links:true,anti_spam:true,anti_repeat:true,max_messages:6,window_seconds:8};
 const existing=await env.DB.prepare("SELECT settings_json FROM module_settings WHERE chat_id=? AND module='security'").bind(id).first();
 let settings=defaults;
 try{if(existing?.settings_json) settings={...defaults,...JSON.parse(existing.settings_json),enabled:true};}catch{}
 const auto={links:{label:"الروابط",enabled:true,limit:1,seconds:10,action:"warn",duration:0},text:{label:"تكرار النصوص",enabled:true,limit:3,seconds:10,action:"mute",duration:600},photos:{label:"تكرار الصور",enabled:true,limit:2,seconds:30,action:"warn",duration:0},videos:{label:"تكرار الفيديوهات",enabled:true,limit:2,seconds:30,action:"warn",duration:0},spam:{label:"سرعة الرسائل",enabled:true,limit:6,seconds:8,action:"mute",duration:600}};
 settings.auto_scan={...auto,...(settings.auto_scan||{})};
 await env.DB.prepare("INSERT INTO module_settings(chat_id,module,enabled,settings_json) VALUES(?,'security',1,?) ON CONFLICT(chat_id,module) DO UPDATE SET enabled=1,settings_json=excluded.settings_json,updated_at=datetime('now')").bind(id,JSON.stringify(settings)).run();
 let info={...chat},invite=chat.invite_link||"",photo=chat.photo?.small_file_id||null;
 try{const full=await telegramCall(env,"getChat",{chat_id:chat.id});info={...info,...full};invite=full.invite_link||invite;photo=full.photo?.small_file_id||photo;}catch{}
 if(!invite){try{const created=await (await import("./telegram.js")).telegramCall(env,"createChatInviteLink",{chat_id:chat.id});invite=created?.invite_link||"";}catch{}}
 const desc=String(info.description||"ماكو وصف مضاف لهذا الكروب.").slice(0,700);
 const title=String(info.title||chat.title||"كروب جديد").slice(0,150);
 const link=invite?'<a href="'+invite.replace(/&/g,"&amp;").replace(/"/g,"&quot;")+'">فتح رابط الكروب</a>':"رابط الدعوة غير متاح حالياً.";
 const caption="<b>🛡️ جعيفر | JAEFER</b>\n<blockquote>تم تفعيل أنظمة جعيفر تلقائياً بهذا الكروب.</blockquote>\n<b>🏷️ اسم الكروب:</b> "+title.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")+"\n<b>🔗 الرابط:</b> "+link+"\n<b>📝 الوصف:</b>\n<blockquote>"+desc.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")+"</blockquote>\n<b>⚙️ الحالة:</b> الحماية والفحص التلقائي مفعّلان.\n<b>📌 تنبيه:</b> امنح جعيفر صلاحيات حذف الرسائل وتقييد الأعضاء وحظرهم حتى تنفذ جميع العقوبات.";
 if(photo){try{await (await import("./telegram.js")).telegramCall(env,"sendPhoto",{chat_id:chat.id,photo,caption,parse_mode:"HTML"});return true;}catch{}}
 await sendMessage(env,chat.id,caption,{parse_mode:"HTML"});return true;
}

import { sendMessage, editMessage, answerCallback, telegramCall } from "./telegram.js";
import { handleSecurityCommand, moderateMessage, showSecurityLog, rememberGroupMember, handleArabicModerationCommand, handleModerationCallback } from "./security.js";
import { handleAutoScanCommand, autoScanMessage } from "./auto_scan.js";
import { handleMusicCommand, handleMusicUpload } from "./music.js";

const MAIN_TEXT = [
  "🛡️ جعيفر | JAEFER",
  "MAINPLUS SECURITY BOT",
  "",
  "مركز إدارة وحماية الكروب.",
  "اختار النظام المطلوب من الأزرار:",
  "",
  "🔐 الحماية أولاً، وباقي الأنظمة مستقلة."
].join("\n");

const MENU = { inline_keyboard: [
  [{text:"🛡️ الحماية والخصوصية",callback_data:"menu:security"}],
  [{text:"📊 التفاعل والنشاط",callback_data:"menu:activity"},{text:"🎮 الألعاب",callback_data:"menu:games"}],
  [{text:"🎯 التسلية والمسابقات",callback_data:"menu:fun"},{text:"🎵 الموسيقى",callback_data:"menu:music"}],
  [{text:"⚙️ أوامر الكروب",callback_data:"menu:group"},{text:"🔧 إعدادات جعيفر",callback_data:"menu:settings"}],
  [{text:"ℹ️ المساعدة والأوامر",callback_data:"menu:help"}]
]};
const PAGES = {
 security:{title:"🛡️ نظام الحماية والخصوصية",body:"أوامر المشرفين:\n/protection on أو off\n/antilink on أو off\n/antispam on أو off\n/antirepeat on أو off\n/securitylog لآخر 10 إجراءات\n\nأوامر الإدارة بالعربي:\nكتم أو تقييد أو طرد أو حظر\nالغاء الكتم أو الغاء التقييد أو الغاء الحظر\nاكتب الأمر مع @username أو بالرد على رسالة العضو."},
 activity:{title:"📊 نظام التفاعل والنشاط",body:"محرك النقاط والمستويات والترحيب قيد التنفيذ."},
 games:{title:"🎮 نظام الألعاب",body:"الألعاب والتحديات قيد التنفيذ."},
 fun:{title:"🎯 نظام التسلية والمسابقات",body:"الألغاز والمسابقات قيد التنفيذ."},
 music:{title:"🎵 نظام الموسيقى",body:"أوامر البحث والتشغيل:\nيوت اسم الأغنية أو مقطع من كلماتها\nشغل اسم الأغنية\nبرو اسم الأغنية\nسمعني اسم الأغنية\n\nيدعم البحث من الخاص والكروب، ويرسل الملفات الصوتية المتاحة مع غلاف الأسطوانة بدون إرسال روابط يوتيوب."},
 group:{title:"⚙️ أوامر الكروب",body:"أوامر إدارة الكروب قيد التنفيذ."},
 settings:{title:"🔧 إعدادات جعيفر",body:"إعدادات مستقلة لكل كروب. أوامر الإدارة للمشرفين فقط."},
 help:{title:"ℹ️ المساعدة",body:"/start أو /menu لفتح القائمة\n/security لعرض أوامر الحماية\n/protection on أو off\n/antilink on أو off\n/antispam on أو off\n/antirepeat on أو off\n/securitylog لآخر 10 إجراءات\n\nكتم / تقييد / طرد / حظر\nالغاء الكتم / الغاء التقييد / الغاء الحظر"}
};
const pageKeyboard=()=>({inline_keyboard:[[{text:"⬅️ القائمة الرئيسية",callback_data:"menu:home"}]]});
async function showPage(env,chatId,messageId,key){
 const page=PAGES[key]; if(!page)return;
 const body=page.title+"\n\n"+page.body;
 if(messageId) await editMessage(env,chatId,messageId,body,{reply_markup:pageKeyboard()});
 else await sendMessage(env,chatId,body,{reply_markup:pageKeyboard()});
}

export async function routeUpdate(update,env){
 if(update.my_chat_member){await activateAddedGroup(update,env);return;}
 const callback=update.callback_query;
 if(callback?.id){
  if(String(callback.data||"").startsWith("mod:")){await handleModerationCallback(callback,env);return;}
  const chatId=callback.message?.chat?.id, messageId=callback.message?.message_id;
  await answerCallback(env,callback.id);
  if(!chatId)return;
  if(callback.data==="menu:home") await editMessage(env,chatId,messageId,MAIN_TEXT,{reply_markup:MENU});
  else if(String(callback.data||"").startsWith("menu:")) await showPage(env,chatId,messageId,String(callback.data).slice(5));
  return;
 }
 const message=update.message || update.edited_message;
 if(!message?.chat?.id)return;
 if(await handleMusicUpload(message,env)) return;
 if(typeof message.text!=="string" && typeof message.caption!=="string"){
  await rememberGroupMember(message,env);
  await autoScanMessage(message,env);
  await moderateMessage(message,env);
  return;
 }
 await rememberGroupMember(message,env);
 if((typeof message.text==="string" || typeof message.caption==="string") && await handleMusicCommand(message,env)) return;
 if(typeof message.text==="string" && await handleArabicModerationCommand(message,env)) return;
 const raw=(message.text || message.caption || "").trim();
 const first=raw.split(/\s+/,1)[0];
 const command=first.split("@",1)[0].toLowerCase();
 const args=raw.split(/\s+/).slice(1);
 if(command==="/securitylog"){await showSecurityLog(message,env);return;}
 if(["/protection","/antilink","/antispam","/antirepeat"].includes(command)){
  await handleSecurityCommand(message,env,command,args);
  return;
 }
 if(command==="/start" || command==="/menu"){
  await sendMessage(env,message.chat.id,MAIN_TEXT,{reply_markup:MENU});
  return;
 }
 if(command==="/help"){await showPage(env,message.chat.id,null,"help");return;}
 if(command==="/security"){await showPage(env,message.chat.id,null,"security");return;}
 await autoScanMessage(message,env);
 await moderateMessage(message,env);
}