import { sendMessage, editMessage, answerCallback } from "./telegram.js";

const MAIN_TEXT = [
  "🛡️ جعيفر | JAEFER",
  "MAINPLUS SECURITY BOT",
  "",
  "مركز إدارة وحماية الكروب.",
  "اختار النظام المطلوب من الأزرار:",
  "",
  "🔐 الحماية أولاً، وباقي الأنظمة مستقلة."
].join("\n");

const MENU = {
  inline_keyboard: [
    [{text:"🛡️ الحماية والخصوصية",callback_data:"menu:security"}],
    [{text:"📊 التفاعل والنشاط",callback_data:"menu:activity"},{text:"🎮 الألعاب",callback_data:"menu:games"}],
    [{text:"🎯 التسلية والمسابقات",callback_data:"menu:fun"},{text:"🎵 الموسيقى",callback_data:"menu:music"}],
    [{text:"⚙️ أوامر الكروب",callback_data:"menu:group"},{text:"🔧 إعدادات جعيفر",callback_data:"menu:settings"}],
    [{text:"ℹ️ المساعدة والأوامر",callback_data:"menu:help"}]
  ]
};

const PAGES = {
  security: {
    title:"🛡️ نظام الحماية والخصوصية",
    body:"إدارة الحماية تشمل مكافحة السبام والتكرار والروابط والتاك، الإنذارات والتقييد، وسجل الإجراءات.\n\nالحالة: قيد التنفيذ والاختبار. لا توجد عقوبات تلقائية مفعّلة حالياً."
  },
  activity: {
    title:"📊 نظام التفاعل والنشاط",
    body:"نظام النقاط والمستويات والترحيب ومتابعة نشاط الأعضاء.\n\nالحالة: واجهة النظام جاهزة، ومحرك النقاط قيد التنفيذ."
  },
  games: {
    title:"🎮 نظام الألعاب",
    body:"ألعاب وتحديات داخل الكروب مع نتائج مستقلة لكل مجموعة.\n\nالحالة: قيد التنفيذ."
  },
  fun: {
    title:"🎯 نظام التسلية والمسابقات",
    body:"ألغاز ومسابقات وأسئلة وتحديات للأعضاء.\n\nالحالة: قيد التنفيذ."
  },
  music: {
    title:"🎵 نظام الموسيقى",
    body:"قسم الموسيقى منفصل عن الحماية. تشغيل الصوت داخل مكالمات تيليگرام يحتاج محرك صوت مستقل، وليس Telegram Bot API وحده.\n\nالحالة: التخطيط والتكامل قيد التنفيذ."
  },
  group: {
    title:"⚙️ أوامر الكروب",
    body:"إدارة القوانين والوصف والاسم والتثبيت والتنظيف والرتب وأوامر الأعضاء.\n\nالحالة: قيد التنفيذ."
  },
  settings: {
    title:"🔧 إعدادات جعيفر",
    body:"إعدادات كل كروب ستكون مستقلة، ولا يقدر عضو عادي يغيّر إعدادات المشرفين.\n\nالحالة: نجهّز نظام الصلاحيات قبل تفعيل الأوامر الحساسة."
  },
  help: {
    title:"ℹ️ المساعدة",
    body:"/start أو /menu لفتح لوحة جعيفر\n/help لعرض المساعدة\n/security لحالة الحماية\n\nأضف جعيفر إلى الكروب وارفعه مشرفاً بالصلاحيات الضرورية قبل اختبار أوامر الإدارة."
  }
};

function pageKeyboard() {
  return {inline_keyboard:[
    [{text:"⬅️ القائمة الرئيسية",callback_data:"menu:home"}]
  ]};
}

async function showMenu(env, chatId) {
  await sendMessage(env, chatId, MAIN_TEXT, {reply_markup:MENU});
}

async function showPage(env, chatId, messageId, key) {
  const page=PAGES[key];
  if (!page) return;
  const body=page.title+"\n\n"+page.body;
  if (messageId) {
    await editMessage(env,chatId,messageId,body,{reply_markup:pageKeyboard()});
  } else {
    await sendMessage(env,chatId,body,{reply_markup:pageKeyboard()});
  }
}

export async function routeUpdate(update, env) {
  const callback=update.callback_query;
  if (callback?.id) {
    const data=String(callback.data||"");
    const chatId=callback.message?.chat?.id;
    const messageId=callback.message?.message_id;
    await answerCallback(env,callback.id);
    if (!chatId) return;
    if (data==="menu:home") {
      await editMessage(env,chatId,messageId,MAIN_TEXT,{reply_markup:MENU});
      return;
    }
    if (data.startsWith("menu:")) {
      await showPage(env,chatId,messageId,data.slice(5));
    }
    return;
  }

  const message=update.message;
  if (!message?.chat?.id || typeof message.text!=="string") return;
  const command=message.text.trim().split(/\s+/,1)[0].split("@",1)[0].toLowerCase();

  if (command==="/start" || command==="/menu") {
    await sendMessage(env,message.chat.id,MAIN_TEXT,{reply_markup:MENU});
    return;
  }
  if (command==="/help") {
    await showPage(env,message.chat.id,null,"help");
    return;
  }
  if (command==="/security") {
    await showPage(env,message.chat.id,null,"security");
  }
}
