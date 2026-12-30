import { sendMessage, editMessage, answerCallback } from "./telegram.js";
import { handleSecurityCommand, moderateMessage, showSecurityLog, rememberGroupMember, handleArabicModerationCommand, handleModerationCallback } from "./security.js";
import { handleAutoScanCommand, autoScanMessage } from "./auto_scan.js";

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
 music:{title:"🎵 نظام الموسيقى",body:"تشغيل الصوت داخل المكالمات يحتاج محرك صوت مستقل. التكامل قيد التنفيذ."},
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
 if(typeof message.text!=="string" && typeof message.caption!=="string"){
  await rememberGroupMember(message,env);
  await autoScanMessage(message,env);
  await moderateMessage(message,env);
  return;
 }
 await rememberGroupMember(message,env);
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
 await moderateMessage(message,env);
}