/**
 * The Ask AI plan card: the files a plan would move or send to Trash.
 *
 * Counts: Arabic has 1, 2 (dual), 3-10 and 11+; Hindi verbs change for 1
 * versus more. Folder and file names are shown exactly as they are.
 */
import { AppLang } from '../appLanguage';

const ar = (n: number, one: string, two: string, few: string, many: string) =>
  n === 1 ? one : n === 2 ? two : n >= 3 && n <= 10 ? few : many;

export type AiPlanText = {
  /** Heading: what the plan does, e.g. 'Move 5 files · 2 to Trash'. */
  heading: (moves: number, trash: number) => string;
  toTrash: string;
  note: string;
  approve: string;
  cancel: string;
  showAll: (n: number) => string;
  showLess: string;
  /** Shown when the plan reached the per-plan limit. */
  capped: (n: number) => string;
  dropped: (n: number) => string;
  nothingToDo: string;
  /** No files to offer: says what plans can act on for now. */
  noFiles: string;
  /** The Cleaner scan was not ready in time. */
  scanning: string;
  couldNotFinish: string;
  /** The plan did something other than what was asked; it was thrown away. */
  mismatch: string;
  /** A move with no folder named by the user. */
  needFolder: string;
  /** Unclear whether to move or bin. */
  whichAction: string;
  /** After Undo of a Trash plan. */
  restoredN: (n: number) => string;
};

const TEXT: Record<AppLang, AiPlanText> = {
  en: {
    heading: (m, t) => [
      m ? `Move ${m === 1 ? '1 file' : `${m} files`}` : '',
      t ? `${t === 1 ? '1 file' : `${t} files`} to Trash` : '',
    ].filter(Boolean).join(' · '),
    toTrash: 'Trash',
    note: 'Nothing changes until you approve. You can undo it afterwards.',
    approve: 'Approve', cancel: 'Cancel',
    showAll: n => `Show all ${n}`,
    showLess: 'Show less',
    capped: n => `A plan covers at most ${n} files at a time. Approve this one, then ask again for the rest.`,
    dropped: n => `${n === 1 ? '1 suggestion was' : `${n} suggestions were`} left out to keep your files safe.`,
    nothingToDo: 'There is nothing to approve for this request.',
    needFolder: 'Tell me which folder to move them to, for example: Move my WhatsApp videos into a folder called Old videos.',
    restoredN: n => `Restored ${n === 1 ? '1 file' : `${n} files`} from Trash.`,
    whichAction: 'One thing at a time, please: either move files into a folder, or send files to Trash. You can ask for the other straight after.',
    mismatch: 'The plan did not match what you asked, so it was not shown. Nothing was changed. Please try again.',
    couldNotFinish: 'The plan could not be finished. The Activity log shows what changed.',
    scanning: 'The Cleaner is still looking through your phone. Try again in a moment.',
    noFiles: 'For now, Ask AI can move or bin the files the Cleaner finds: WhatsApp and Telegram media, APKs, old downloads and old screenshots. None were found for this request.',
  },
  ar: {
    heading: (m, t) => [
      m ? `نقل ${ar(m, 'ملف واحد', 'ملفين', `${m} ملفات`, `${m} ملفاً`)}` : '',
      t ? `${ar(t, 'ملف واحد', 'ملفان', `${t} ملفات`, `${t} ملفاً`)} إلى المهملات` : '',
    ].filter(Boolean).join(' · '),
    toTrash: 'المهملات',
    note: 'لن يتغير شيء حتى توافق. ويمكنك التراجع بعد ذلك.',
    approve: 'موافقة', cancel: 'إلغاء',
    showAll: n => `عرض الكل (${n})`,
    showLess: 'عرض أقل',
    capped: n => `تشمل الخطة ${n} ملف كحد أقصى في كل مرة. وافق على هذه الخطة ثم اطلب الباقي.`,
    dropped: n => `${ar(n, 'استُبعد اقتراح واحد', 'استُبعد اقتراحان', `استُبعدت ${n} اقتراحات`, `استُبعد ${n} اقتراحاً`)} للحفاظ على أمان ملفاتك.`,
    nothingToDo: 'لا يوجد ما تتم الموافقة عليه لهذا الطلب.',
    needFolder: 'أخبرني إلى أي مجلد أنقلها، مثلاً: انقل فيديوهات WhatsApp إلى مجلد اسمه فيديوهات قديمة.',
    restoredN: n => `${ar(n, 'استُعيد ملف واحد', 'استُعيد ملفان', `استُعيدت ${n} ملفات`, `استُعيد ${n} ملفاً`)} من المهملات.`,
    whichAction: 'طلب واحد في كل مرة من فضلك: إما نقل الملفات إلى مجلد، أو إرسالها إلى المهملات. ويمكنك طلب الآخر بعده مباشرة.',
    mismatch: 'لم تطابق الخطة ما طلبته، لذلك لم تُعرض. لم يتغير شيء. حاول مرة أخرى.',
    couldNotFinish: 'تعذّر إكمال الخطة. يعرض سجل النشاط ما تغيّر.',
    scanning: 'لا يزال المنظّف يفحص هاتفك. حاول مرة أخرى بعد لحظة.',
    noFiles: 'حالياً يمكن لـ «اسأل الذكاء الاصطناعي» نقل الملفات التي يجدها المنظّف أو إرسالها إلى المهملات: وسائط WhatsApp وTelegram وملفات APK والتنزيلات القديمة ولقطات الشاشة القديمة. لم يُعثر على أي منها لهذا الطلب.',
  },
  hi: {
    heading: (m, t) => [
      m ? (m === 1 ? '1 फ़ाइल मूव होगी' : `${m} फ़ाइलें मूव होंगी`) : '',
      t ? `${t === 1 ? '1 फ़ाइल ट्रैश में जाएगी' : `${t} फ़ाइलें ट्रैश में जाएँगी`}` : '',
    ].filter(Boolean).join(' · '),
    toTrash: 'ट्रैश',
    note: 'आपकी मंज़ूरी के बिना कुछ नहीं बदलेगा। बाद में आप इसे पहले जैसा कर सकते हैं।',
    approve: 'मंज़ूर करें', cancel: 'रद्द करें',
    showAll: n => `सभी ${n} देखें`,
    showLess: 'कम दिखाएँ',
    capped: n => `एक प्लान में एक बार में ज़्यादा से ज़्यादा ${n} फ़ाइलें होती हैं। इसे मंज़ूर करें, फिर बाकी के लिए दोबारा पूछें।`,
    dropped: n => `आपकी फ़ाइलों की सुरक्षा के लिए ${n === 1 ? '1 सुझाव हटाया गया' : `${n} सुझाव हटाए गए`}।`,
    nothingToDo: 'इस अनुरोध के लिए मंज़ूर करने को कुछ नहीं है।',
    needFolder: 'बताइए कि इन्हें किस फ़ोल्डर में मूव करना है, जैसे: मेरे WhatsApp वीडियो Old videos फ़ोल्डर में मूव करो।',
    restoredN: n => n === 1 ? '1 फ़ाइल ट्रैश से वापस लाई गई।' : `${n} फ़ाइलें ट्रैश से वापस लाई गईं।`,
    whichAction: 'कृपया एक बार में एक ही काम: या तो फ़ाइलें किसी फ़ोल्डर में मूव करें, या ट्रैश में भेजें। दूसरा काम उसके तुरंत बाद कह सकते हैं।',
    mismatch: 'प्लान आपके कहे से मेल नहीं खाता था, इसलिए दिखाया नहीं गया। कुछ नहीं बदला। कृपया फिर से कोशिश करें।',
    couldNotFinish: 'प्लान पूरा नहीं हो सका। एक्टिविटी में देखें कि क्या बदला।',
    scanning: 'क्लीनर अभी आपका फ़ोन देख रहा है। एक पल बाद फिर से कोशिश करें।',
    noFiles: 'अभी AI से पूछें क्लीनर को मिलने वाली फ़ाइलों को ही मूव कर सकता है या ट्रैश में भेज सकता है: WhatsApp और Telegram मीडिया, APK, पुराने डाउनलोड और पुराने स्क्रीनशॉट। इस अनुरोध के लिए ऐसी कोई फ़ाइल नहीं मिली।',
  },
};

export function aiPlanText(lang: AppLang): AiPlanText {
  return TEXT[lang] ?? TEXT.en;
}
