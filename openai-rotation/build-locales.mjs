import { mkdirSync, writeFileSync } from "node:fs"

const keys = "title|remaining|primary|secondary|active|balance|use|refresh|empty".split("|")
const messages = `
en|ChatGPT accounts|Remaining usage limits and available resets|5 hours|Weekly|Active|Available resets|Use reset|Refresh|No data available
ru|Аккаунты ChatGPT|Остаток лимитов и доступные сбросы|5 часов|Неделя|Активный|Доступно сбросов|Использовать сброс|Обновить|Нет данных
uk|Облікові записи ChatGPT|Залишок лімітів і доступні скидання|5 год|Тиждень|Активний|Доступно скидань|Скинути ліміт|Оновити|Немає даних
de|ChatGPT-Konten|Verbleibende Kontingente und verfügbare Zurücksetzungen|5 Std.|Woche|Aktiv|Verfügbare Zurücksetzungen|Zurücksetzen|Aktualisieren|Keine Daten verfügbar
fr|Comptes ChatGPT|Quotas restants et réinitialisations disponibles|5 h|Semaine|Actif|Réinitialisations disponibles|Réinitialiser|Actualiser|Aucune donnée
es|Cuentas de ChatGPT|Cuotas restantes y restablecimientos disponibles|5 horas|Semana|Activa|Restablecimientos disponibles|Restablecer|Actualizar|Sin datos
br|Contas do ChatGPT|Limites restantes e redefinições disponíveis|5 horas|Semana|Ativa|Redefinições disponíveis|Redefinir|Atualizar|Sem dados
pt|Contas do ChatGPT|Limites restantes e reposições disponíveis|5 horas|Semana|Ativa|Reposições disponíveis|Repor limite|Atualizar|Sem dados
it|Account ChatGPT|Quote residue e ripristini disponibili|5 ore|Settimana|Attivo|Ripristini disponibili|Ripristina|Aggiorna|Nessun dato
pl|Konta ChatGPT|Pozostałe limity i dostępne resetowania|5 godz.|Tydzień|Aktywne|Dostępne resetowania|Zresetuj limit|Odśwież|Brak danych
zh|ChatGPT 账户|剩余额度和可用重置次数|5 小时|每周|当前|可用重置次数|重置额度|刷新|暂无数据
zht|ChatGPT 帳戶|剩餘額度和可用重設次數|5 小時|每週|使用中|可用重設次數|重設額度|重新整理|暫無資料
ja|ChatGPT アカウント|利用上限の残りとリセット可能回数|5 時間|週間|使用中|リセット可能回数|リセットする|更新|データなし
ko|ChatGPT 계정|남은 사용량 및 사용 가능한 초기화 횟수|5시간|주간|사용 중|초기화 가능 횟수|한도 초기화|새로고침|데이터 없음
ar|حسابات ChatGPT|الحصص المتبقية ومرات إعادة الضبط المتاحة|٥ ساعات|أسبوعي|نشط|مرات إعادة الضبط المتاحة|إعادة الضبط|تحديث|لا توجد بيانات
fa|حساب‌های ChatGPT|سهمیهٔ باقی‌مانده و دفعات بازنشانی موجود|۵ ساعت|هفتگی|فعال|دفعات بازنشانی موجود|بازنشانی|تازه‌سازی|داده‌ای موجود نیست
he|חשבונות ChatGPT|יתרת המכסות והאיפוסים הזמינים|5 שעות|שבועי|פעיל|איפוסים זמינים|איפוס המכסה|רענון|אין נתונים
tr|ChatGPT hesapları|Kalan kotalar ve kullanılabilir sıfırlamalar|5 saat|Haftalık|Etkin|Sıfırlama hakkı|Kotayı sıfırla|Yenile|Veri yok
nl|ChatGPT-accounts|Resterende quota en beschikbare resets|5 uur|Week|Actief|Beschikbare resets|Limiet resetten|Vernieuwen|Geen gegevens
sv|ChatGPT-konton|Återstående kvoter och tillgängliga återställningar|5 tim|Vecka|Aktivt|Tillgängliga återställningar|Återställ|Uppdatera|Inga data
no|ChatGPT-kontoer|Gjenværende kvoter og tilgjengelige tilbakestillinger|5 timer|Uke|Aktiv|Tilgjengelige tilbakestillinger|Tilbakestill|Oppdater|Ingen data
da|ChatGPT-konti|Resterende kvoter og tilgængelige nulstillinger|5 timer|Uge|Aktiv|Tilgængelige nulstillinger|Nulstil|Opdater|Ingen data
fi|ChatGPT-tilit|Jäljellä olevat kiintiöt ja käytettävissä olevat nollaukset|5 t|Viikko|Aktiivinen|Nollauksia jäljellä|Nollaa|Päivitä|Ei tietoja
is|ChatGPT-reikningar|Eftirstöðvar kvóta og tiltækar endurstillingar|5 klst.|Vika|Virkur|Tiltækar endurstillingar|Endurstilla|Uppfæra|Engin gögn
fo|ChatGPT-kontur|Eftirverandi kvotur og tøkar endurstillingar|5 tímar|Vika|Virk|Tøkar endurstillingar|Endurstilla|Dagfør|Ongar upplýsingar
cs|Účty ChatGPT|Zbývající limity a dostupná obnovení|5 hodin|Týden|Aktivní|Dostupná obnovení|Obnovit limit|Aktualizovat|Žádná data
sk|Účty ChatGPT|Zostávajúce limity a dostupné obnovenia|5 hodín|Týždeň|Aktívny|Dostupné obnovenia|Obnoviť limit|Aktualizovať|Žiadne údaje
sl|Računi ChatGPT|Preostale kvote in razpoložljive ponastavitve|5 ur|Teden|Aktiven|Ponastavitve na voljo|Ponastavi|Osveži|Ni podatkov
sr|ChatGPT налози|Преостале квоте и доступна ресетовања|5 сати|Недеља|Активан|Доступна ресетовања|Ресетуј лимит|Освежи|Нема података
hr|ChatGPT računi|Preostale kvote i dostupna poništavanja|5 sati|Tjedan|Aktivan|Dostupna poništavanja|Poništi limit|Osvježi|Nema podataka
bs|ChatGPT računi|Preostale kvote i dostupna resetovanja|5 sati|Sedmica|Aktivan|Dostupna resetovanja|Resetuj limit|Osvježi|Nema podataka
bg|Акаунти в ChatGPT|Оставащи лимити и налични нулирания|5 часа|Седмица|Активен|Налични нулирания|Нулирай лимита|Опресни|Няма данни
mk|Сметки на ChatGPT|Преостанати квоти и достапни ресетирања|5 часа|Недела|Активна|Достапни ресетирања|Ресетирај|Освежи|Нема податоци
sq|Llogaritë e ChatGPT|Kuotat e mbetura dhe rivendosjet e disponueshme|5 orë|Java|Aktive|Rivendosje të disponueshme|Rivendos kufirin|Rifresko|Nuk ka të dhëna
hu|ChatGPT-fiókok|Fennmaradó keretek és elérhető visszaállítások|5 óra|Heti|Aktív|Elérhető visszaállítások|Visszaállítás|Frissítés|Nincs adat
ro|Conturi ChatGPT|Limite rămase și resetări disponibile|5 ore|Săptămână|Activ|Resetări disponibile|Resetează limita|Actualizează|Nu există date
el|Λογαριασμοί ChatGPT|Υπόλοιπο ορίων και διαθέσιμες επαναφορές|5 ώρες|Εβδομάδα|Ενεργός|Διαθέσιμες επαναφορές|Επαναφορά|Ανανέωση|Χωρίς δεδομένα
ca|Comptes de ChatGPT|Quotes restants i restabliments disponibles|5 hores|Setmana|Actiu|Restabliments disponibles|Restableix|Actualitza|Sense dades
et|ChatGPT kontod|Allesjäänud mahud ja saadaolevad lähtestamised|5 tundi|Nädal|Aktiivne|Lähtestamisi saadaval|Lähtesta|Värskenda|Andmed puuduvad
lt|„ChatGPT“ paskyros|Likusios kvotos ir galimi atkūrimai|5 val.|Savaitė|Aktyvi|Galimi atkūrimai|Atkurti limitą|Atnaujinti|Nėra duomenų
lv|ChatGPT konti|Atlikušās kvotas un pieejamās atiestatīšanas reizes|5 st.|Nedēļa|Aktīvs|Pieejamās atiestatīšanas reizes|Atiestatīt|Atsvaidzināt|Nav datu
az|ChatGPT hesabları|Qalan limitlər və mövcud sıfırlamalar|5 saat|Həftəlik|Aktiv|Mövcud sıfırlamalar|Limiti sıfırla|Yenilə|Məlumat yoxdur
ka|ChatGPT ანგარიშები|დარჩენილი ლიმიტები და ხელმისაწვდომი განულებები|5 საათი|კვირა|აქტიური|განულებების რაოდენობა|განულება|განახლება|მონაცემები არ არის
hy|ChatGPT հաշիվներ|Մնացած սահմանաչափերը և հասանելի զրոյացումները|5 ժամ|Շաբաթ|Ակտիվ|Հասանելի զրոյացումներ|Զրոյացնել|Թարմացնել|Տվյալներ չկան
uz|ChatGPT hisoblari|Qolgan limitlar va mavjud tiklashlar|5 soat|Haftalik|Faol|Mavjud tiklashlar|Limitni tiklash|Yangilash|Maʼlumot yoʻq
tg|Ҳисобҳои ChatGPT|Маҳдудиятҳои боқимонда ва барқароркуниҳои дастрас|5 соат|Ҳафта|Фаъол|Барқароркуниҳои дастрас|Барқарор кардан|Навсозӣ|Маълумот нест
tk|ChatGPT hasaplary|Galan çäkler we elýeterli nol etmeler|5 sagat|Hepde|Işjeň|Elýeterli nol etmeler|Çägi nolla|Täzele|Maglumat ýok
mn|ChatGPT бүртгэлүүд|Үлдсэн эрх болон хязгаар сэргээх боломж|5 цаг|7 хоног|Идэвхтэй|Сэргээх эрх|Хязгаар сэргээх|Шинэчлэх|Өгөгдөл алга
id|Akun ChatGPT|Sisa kuota dan reset yang tersedia|5 jam|Mingguan|Aktif|Reset tersedia|Reset kuota|Segarkan|Tidak ada data
ms|Akaun ChatGPT|Baki kuota dan tetapan semula yang tersedia|5 jam|Mingguan|Aktif|Tetapan semula tersedia|Tetapkan semula|Muat semula|Tiada data
vi|Tài khoản ChatGPT|Hạn mức còn lại và số lượt đặt lại|5 giờ|Tuần|Đang dùng|Lượt đặt lại còn lại|Đặt lại hạn mức|Làm mới|Không có dữ liệu
th|บัญชี ChatGPT|โควตาคงเหลือและจำนวนครั้งที่รีเซ็ตได้|5 ชม.|รายสัปดาห์|ใช้งานอยู่|จำนวนครั้งที่รีเซ็ตได้|รีเซ็ตโควตา|รีเฟรช|ไม่มีข้อมูล
hi|ChatGPT खाते|शेष उपयोग सीमा और उपलब्ध रीसेट|5 घंटे|साप्ताहिक|सक्रिय|उपलब्ध रीसेट|सीमा रीसेट करें|रीफ़्रेश करें|डेटा उपलब्ध नहीं है
bn|ChatGPT অ্যাকাউন্ট|অবশিষ্ট সীমা ও উপলভ্য রিসেট|৫ ঘণ্টা|সাপ্তাহিক|সক্রিয়|উপলভ্য রিসেট|সীমা রিসেট করুন|রিফ্রেশ করুন|কোনো তথ্য নেই
ne|ChatGPT खाताहरू|बाँकी सीमा र उपलब्ध रिसेटहरू|५ घण्टा|साप्ताहिक|सक्रिय|उपलब्ध रिसेटहरू|सीमा रिसेट गर्नुहोस्|ताजा गर्नुहोस्|डेटा छैन
pa|ChatGPT ਖਾਤੇ|ਬਾਕੀ ਸੀਮਾਵਾਂ ਅਤੇ ਉਪਲਬਧ ਰੀਸੈੱਟ|5 ਘੰਟੇ|ਹਫ਼ਤਾਵਾਰੀ|ਸਰਗਰਮ|ਉਪਲਬਧ ਰੀਸੈੱਟ|ਸੀਮਾ ਰੀਸੈੱਟ ਕਰੋ|ਤਾਜ਼ਾ ਕਰੋ|ਕੋਈ ਡਾਟਾ ਨਹੀਂ
ur|ChatGPT اکاؤنٹس|باقی حدود اور دستیاب ری سیٹ|۵ گھنٹے|ہفتہ وار|فعال|دستیاب ری سیٹ|حد ری سیٹ کریں|تازہ کریں|ڈیٹا دستیاب نہیں
si|ChatGPT ගිණුම්|ඉතිරි සීමා සහ ලබාගත හැකි යළි සැකසීම්|පැය 5|සතිපතා|සක්‍රියයි|ඉතිරි යළි සැකසීම්|යළි සකසන්න|නැවුම් කරන්න|දත්ත නැත
am|የChatGPT መለያዎች|የቀሩ ገደቦች እና የሚገኙ ዳግም ማስጀመሪያዎች|5 ሰዓት|ሳምንታዊ|ንቁ|የሚገኙ ዳግም ማስጀመሪያዎች|ዳግም አስጀምር|አድስ|ውሂብ የለም
kab|Imiḍanen n ChatGPT|Tilisa i d-yegran d wallusen i yellan|5 n yisragen|Dduṛt|Urmid|Allusen i yellan|Ales awennez|Smiren|Ulac isefka
km|គណនី ChatGPT|កម្រិតនៅសល់ និងចំនួនដងដែលអាចកំណត់ឡើងវិញ|៥ ម៉ោង|ប្រចាំសប្តាហ៍|សកម្ម|ចំនួនដងដែលអាចកំណត់ឡើងវិញ|កំណត់ឡើងវិញ|ផ្ទុកឡើងវិញ|គ្មានទិន្នន័យ
lo|ບັນຊີ ChatGPT|ໂຄຕາທີ່ເຫຼືອ ແລະ ຈຳນວນຄັ້ງທີ່ຣີເຊັດໄດ້|5 ຊົ່ວໂມງ|ລາຍອາທິດ|ກຳລັງໃຊ້|ຈຳນວນຄັ້ງທີ່ຣີເຊັດໄດ້|ຣີເຊັດ|ໂຫຼດຄືນ|ບໍ່ມີຂໍ້ມູນ
my|ChatGPT အကောင့်များ|ကျန်ရှိသော ကန့်သတ်ချက်များနှင့် ပြန်သတ်မှတ်နိုင်သည့် အကြိမ်ရေ|၅ နာရီ|အပတ်စဉ်|အသုံးပြုနေသည်|ပြန်သတ်မှတ်နိုင်သည့် အကြိမ်ရေ|ပြန်သတ်မှတ်ရန်|ပြန်တင်ရန်|ဒေတာမရှိပါ
dv|ChatGPT އެކައުންޓްތައް|ބާކީ ހުރި ހައްދުތަކާއި ރީސެޓް ކުރެވޭ އަދަދު|5 ގަޑިއިރު|ހަފްތާއަކު|އެކްޓިވް|ރީސެޓް ކުރެވޭ އަދަދު|ރީސެޓް ކުރޭ|ރިފްރެޝް ކުރޭ|ޑޭޓާ ނެތް
dz|ChatGPT རྩིས་ཁྲ།|ལྷག་ལུས་ཀྱི་ཚད་དང་སླར་སྒྲིག་གྱངས་ཁ།|ཆུ་ཚོད་༥|བདུན་ཕྲག|ཤུགས་ལྡན།|སླར་སྒྲིག་གྱངས་ཁ།|སླར་སྒྲིག|ཡང་བསྐྱར་གསར་བཟོ།|གནད་སྡུད་མེད།
`
const resetFailed = {
  en: "Reset not verified. Check ChatGPT before trying again.",
  ru: "Сброс не подтверждён. Перед повтором проверьте остаток в ChatGPT.",
  uk: "Скидання не підтверджено. Перевірте залишок у ChatGPT.",
  de: "Zurücksetzung nicht bestätigt. Bitte in ChatGPT prüfen.",
  fr: "Réinitialisation non confirmée. Vérifiez dans ChatGPT.",
  es: "Restablecimiento sin confirmar. Comprueba ChatGPT.",
  br: "Redefinição não confirmada. Confira no ChatGPT.",
  pt: "Reposição não confirmada. Verifique no ChatGPT.",
  it: "Ripristino non confermato. Controlla in ChatGPT.",
  pl: "Nie potwierdzono resetu. Sprawdź w ChatGPT.",
  zh: "未确认重置。请先在 ChatGPT 中查看。",
  zht: "尚未確認重設。請先在 ChatGPT 中查看。",
  ja: "リセットを確認できません。ChatGPT で確認してください。",
  ko: "초기화를 확인할 수 없습니다. ChatGPT에서 확인하세요.",
  ar: "لم يتم تأكيد إعادة الضبط. تحقق في ChatGPT.",
  fa: "بازنشانی تأیید نشد. در ChatGPT بررسی کنید.",
  he: "האיפוס לא אושר. יש לבדוק ב־ChatGPT.",
  tr: "Sıfırlama doğrulanamadı. ChatGPT’yi kontrol edin.",
  nl: "Reset niet bevestigd. Controleer ChatGPT.",
  sv: "Återställningen är inte bekräftad. Kontrollera i ChatGPT.",
  no: "Tilbakestilling ikke bekreftet. Sjekk ChatGPT.",
  da: "Nulstilling ikke bekræftet. Tjek ChatGPT.",
  fi: "Nollausta ei vahvistettu. Tarkista ChatGPT:stä.",
  is: "Endurstilling ekki staðfest. Athugaðu í ChatGPT.",
  fo: "Endurstilling ikki váttað. Kanna í ChatGPT.",
  cs: "Obnovení nebylo potvrzeno. Zkontrolujte ChatGPT.",
  sk: "Obnovenie nebolo potvrdené. Skontrolujte ChatGPT.",
  sl: "Ponastavitev ni potrjena. Preverite v ChatGPT.",
  sr: "Ресетовање није потврђено. Проверите у ChatGPT-у.",
  hr: "Poništavanje nije potvrđeno. Provjerite ChatGPT.",
  bs: "Resetovanje nije potvrđeno. Provjerite ChatGPT.",
  bg: "Нулирането не е потвърдено. Проверете в ChatGPT.",
  mk: "Ресетирањето не е потврдено. Проверете во ChatGPT.",
  sq: "Rivendosja nuk u konfirmua. Kontrolloni ChatGPT.",
  hu: "A visszaállítás nincs megerősítve. Ellenőrizze a ChatGPT-ben.",
  ro: "Resetare neconfirmată. Verifică în ChatGPT.",
  el: "Η επαναφορά δεν επιβεβαιώθηκε. Ελέγξτε το ChatGPT.",
  ca: "Restabliment no confirmat. Comprova ChatGPT.",
  et: "Lähtestamine kinnitamata. Kontrolli ChatGPT-s.",
  lt: "Atkūrimas nepatvirtintas. Patikrinkite „ChatGPT“.",
  lv: "Atiestatīšana nav apstiprināta. Pārbaudiet ChatGPT.",
  az: "Sıfırlama təsdiqlənmədi. ChatGPT-də yoxlayın.",
  ka: "განულება არ დადასტურდა. შეამოწმეთ ChatGPT.",
  hy: "Զրոյացումը չի հաստատվել։ Ստուգեք ChatGPT-ում։",
  uz: "Tiklash tasdiqlanmadi. ChatGPT’da tekshiring.",
  tg: "Барқароркунӣ тасдиқ нашуд. Дар ChatGPT санҷед.",
  tk: "Nol etmek tassyklanmady. ChatGPT-de barlaň.",
  mn: "Сэргээлт баталгаажаагүй. ChatGPT дээр шалгана уу.",
  id: "Reset belum dikonfirmasi. Periksa ChatGPT.",
  ms: "Tetapan semula belum disahkan. Semak ChatGPT.",
  vi: "Chưa xác nhận đặt lại. Hãy kiểm tra ChatGPT.",
  th: "ยังไม่ยืนยันการรีเซ็ต โปรดตรวจสอบใน ChatGPT",
  hi: "रीसेट की पुष्टि नहीं हुई। ChatGPT में जाँचें।",
  bn: "রিসেট নিশ্চিত হয়নি। ChatGPT-তে দেখুন।",
  ne: "रिसेट पुष्टि भएन। ChatGPT मा जाँच गर्नुहोस्।",
  pa: "ਰੀਸੈੱਟ ਦੀ ਪੁਸ਼ਟੀ ਨਹੀਂ ਹੋਈ। ChatGPT ਵਿੱਚ ਜਾਂਚੋ।",
  ur: "ری سیٹ کی تصدیق نہیں ہوئی۔ ChatGPT میں دیکھیں۔",
  si: "යළි සැකසීම තහවුරු වී නැත. ChatGPT බලන්න.",
  am: "ዳግም ማስጀመሩ አልተረጋገጠም። ChatGPT ይመልከቱ።",
  kab: "Allus ur yettwasentem ara. Senqed deg ChatGPT.",
  km: "មិនទាន់បញ្ជាក់ការកំណត់ឡើងវិញទេ។ សូមពិនិត្យក្នុង ChatGPT។",
  lo: "ຍັງບໍ່ຢືນຢັນການຣີເຊັດ. ກວດໃນ ChatGPT.",
  my: "ပြန်သတ်မှတ်မှု အတည်မပြုရသေးပါ။ ChatGPT တွင် စစ်ဆေးပါ။",
  dv: "ރީސެޓް ކުރެވުނުކަން ކަށަވަރުނުވޭ. ChatGPT ބަލާލާށެވެ.",
  dz: "སླར་སྒྲིག་ངེས་གཏན་མ་བྱུང་། ChatGPT ནང་ཞིབ་དཔྱད་འབད།",
}
const resumeMessages = new Map(
  `
en|Auto-resume tasks|Resume paused sessions as soon as both limits are available on one account.|Waiting|Could not save setting
ru|Автовозобновление задач|Продолжать приостановленные задачи, как только на одном аккаунте доступны оба лимита.|Ожидают|Не удалось сохранить настройку
uk|Автовідновлення завдань|Продовжувати завдання, щойно обидва ліміти доступні на одному акаунті.|Очікують|Не вдалося зберегти налаштування
de|Aufgaben automatisch fortsetzen|Pausierte Aufgaben fortsetzen, sobald ein Konto beide Kontingente hat.|Wartend|Einstellung konnte nicht gespeichert werden
fr|Reprise automatique|Reprendre les tâches dès qu’un compte dispose des deux quotas.|En attente|Échec de l’enregistrement
es|Reanudación automática|Reanudar las tareas cuando una cuenta tenga ambas cuotas disponibles.|En espera|No se pudo guardar el ajuste
br|Retomar tarefas automaticamente|Retomar quando uma conta tiver saldo nas duas cotas.|Aguardando|Não foi possível salvar a configuração
pt|Retomar tarefas automaticamente|Retomar quando uma conta tiver saldo nas duas quotas.|Em espera|Não foi possível guardar a definição
it|Ripresa automatica|Riprendi le attività quando entrambi i limiti sono disponibili su un account.|In attesa|Impossibile salvare
pl|Automatyczne wznawianie|Wznów zadania, gdy oba limity będą dostępne na jednym koncie.|Oczekujące|Nie udało się zapisać ustawienia
zh|自动恢复任务|当同一账户的两项额度均可用时，立即恢复暂停的任务。|等待中|无法保存设置
zht|自動繼續工作|當同一帳戶的兩項額度均可用時，立即繼續暫停的工作。|等待中|無法儲存設定
ja|タスクの自動再開|1 つのアカウントで両方の利用枠が回復したら、タスクを再開します。|待機中|設定を保存できませんでした
ko|작업 자동 재개|한 계정에서 두 한도를 모두 사용할 수 있으면 작업을 재개합니다.|대기 중|설정을 저장할 수 없습니다
ar|استئناف المهام تلقائيًا|استئناف المهام عند توفر الحصتين في حساب واحد.|قيد الانتظار|تعذر حفظ الإعداد
fa|ادامهٔ خودکار کارها|وقتی هر دو سهمیه در یک حساب موجود شد، کارها را ادامه بده.|در انتظار|ذخیرهٔ تنظیمات ممکن نشد
he|חידוש משימות אוטומטי|חידוש המשימות כששתי המכסות זמינות בחשבון אחד.|בהמתנה|שמירת ההגדרה נכשלה
tr|Görevleri otomatik sürdür|Bir hesapta iki kota da kullanılabilir olduğunda devam et.|Bekleyen|Ayar kaydedilemedi
nl|Taken automatisch hervatten|Hervat zodra beide quota op één account beschikbaar zijn.|Wachtend|Instelling opslaan mislukt
sv|Återuppta uppgifter automatiskt|Fortsätt när båda kvoterna är tillgängliga på samma konto.|Väntar|Kunde inte spara inställningen
no|Fortsett oppgaver automatisk|Fortsett når begge kvotene er tilgjengelige på samme konto.|Venter|Kunne ikke lagre innstillingen
da|Genoptag opgaver automatisk|Fortsæt, når begge kvoter er tilgængelige på samme konto.|Venter|Kunne ikke gemme indstillingen
fi|Jatka tehtäviä automaattisesti|Jatka, kun molemmat kiintiöt ovat käytettävissä samalla tilillä.|Odottaa|Asetusta ei voitu tallentaa
is|Halda sjálfkrafa áfram|Haltu áfram þegar báðir kvótar eru tiltækir á sama reikningi.|Í bið|Ekki tókst að vista stillinguna
fo|Halt sjálvvirkandi fram|Halt fram tá báðar kvoturnar eru tøkar á somu kontu.|Bíðar|Fekk ikki goymt stillingina
cs|Automatické pokračování|Pokračovat v úlohách, jakmile budou oba limity dostupné na jednom účtu.|Čeká|Nastavení se nepodařilo uložit
sk|Automatické pokračovanie|Pokračovať v úlohách, keď budú oba limity dostupné na jednom účte.|Čaká|Nastavenie sa nepodarilo uložiť
sl|Samodejno nadaljevanje|Nadaljuj opravila, ko sta obe kvoti na voljo v istem računu.|Na čakanju|Nastavitve ni bilo mogoče shraniti
sr|Аутоматски наставак|Настави задатке чим су обе квоте доступне на истом налогу.|На чекању|Чување подешавања није успело
hr|Automatski nastavak|Nastavi zadatke čim su obje kvote dostupne na istom računu.|Na čekanju|Spremanje postavke nije uspjelo
bs|Automatski nastavak|Nastavi zadatke čim su obje kvote dostupne na istom računu.|Na čekanju|Čuvanje postavke nije uspjelo
bg|Автоматично продължаване|Продължаване на задачите, когато и двата лимита са налични в един акаунт.|Изчакват|Настройката не бе запазена
mk|Автоматско продолжување|Продолжи кога двете квоти се достапни на иста сметка.|Чекаат|Поставката не е зачувана
sq|Vazhdim automatik|Vazhdo detyrat kur të dyja kuotat janë në dispozicion në një llogari.|Në pritje|Cilësimi nuk u ruajt
hu|Feladatok automatikus folytatása|Folytatás, ha egy fiókban mindkét keret elérhető.|Várakozik|A beállítás mentése sikertelen
ro|Reluare automată|Reia sarcinile când ambele cote sunt disponibile pe același cont.|În așteptare|Setarea nu a fost salvată
el|Αυτόματη συνέχιση|Συνέχιση μόλις και τα δύο όρια είναι διαθέσιμα στον ίδιο λογαριασμό.|Σε αναμονή|Αποτυχία αποθήκευσης
ca|Represa automàtica|Reprèn les tasques quan un compte tingui les dues quotes disponibles.|En espera|No s’ha pogut desar la configuració
et|Ülesannete automaatne jätkamine|Jätka, kui mõlemad kvoodid on samal kontol saadaval.|Ootel|Seadet ei saanud salvestada
lt|Automatinis užduočių tęsimas|Tęsti, kai abi kvotos pasiekiamos toje pačioje paskyroje.|Laukia|Nepavyko išsaugoti nuostatos
lv|Automātiska atsākšana|Atsākt uzdevumus, kad abas kvotas pieejamas vienā kontā.|Gaida|Neizdevās saglabāt iestatījumu
az|Tapşırıqları avtomatik davam etdir|Bir hesabda hər iki limit əlçatan olduqda davam et.|Gözləyir|Ayar saxlanmadı
ka|დავალებების ავტომატურად გაგრძელება|გააგრძელე, როცა ორივე ლიმიტი ხელმისაწვდომია ერთ ანგარიშზე.|ელოდება|პარამეტრი ვერ შეინახა
hy|Շարունակել ինքնաշխատ|Շարունակել առաջադրանքները, երբ երկու սահմանաչափերն էլ հասանելի են նույն հաշվում։|Սպասում են|Չհաջողվեց պահպանել կարգավորումը
uz|Vazifalarni avtomatik davom ettirish|Bitta hisobda ikkala limit ham mavjud bo‘lganda davom eting.|Kutilmoqda|Sozlama saqlanmadi
tg|Идомаи худкори вазифаҳо|Вақте ҳар ду маҳдудият дар як ҳисоб дастрасанд, идома диҳед.|Дар интизорӣ|Танзим сабт нашуд
tk|Ýumuşlary awtomatik dowam et|Bir hasapda iki çäk hem elýeterli bolanda dowam et.|Garaşýar|Sazlama ýatda saklanmady
mn|Даалгаврыг автоматаар үргэлжлүүлэх|Нэг бүртгэлд хоёр эрх хоёулаа боломжтой болмогц үргэлжлүүлнэ.|Хүлээж буй|Тохиргоог хадгалж чадсангүй
id|Lanjutkan tugas otomatis|Lanjutkan saat kedua kuota tersedia di satu akun.|Menunggu|Gagal menyimpan pengaturan
ms|Sambung tugas secara automatik|Sambung apabila kedua-dua kuota tersedia pada satu akaun.|Menunggu|Tetapan gagal disimpan
vi|Tự động tiếp tục tác vụ|Tiếp tục khi cả hai hạn mức khả dụng trên cùng một tài khoản.|Đang chờ|Không thể lưu cài đặt
th|ทำงานต่ออัตโนมัติ|ทำงานต่อเมื่อบัญชีเดียวกันมีโควตาทั้งสองแบบพร้อมใช้|กำลังรอ|บันทึกการตั้งค่าไม่ได้
hi|काम अपने आप फिर शुरू करें|एक खाते में दोनों कोटे उपलब्ध होते ही काम जारी रखें।|प्रतीक्षारत|सेटिंग सेव नहीं हुई
bn|স্বয়ংক্রিয়ভাবে কাজ আবার শুরু করুন|একই অ্যাকাউন্টে দুটি কোটা পাওয়া গেলেই কাজ চালিয়ে যান।|অপেক্ষায়|সেটিং সংরক্ষণ করা যায়নি
ne|काम स्वतः जारी राख्नुहोस्|एउटै खातामा दुवै कोटा उपलब्ध हुँदा काम जारी राख्नुहोस्।|प्रतीक्षामा|सेटिङ सुरक्षित भएन
pa|ਕੰਮ ਆਪਣੇ ਆਪ ਮੁੜ ਸ਼ੁਰੂ ਕਰੋ|ਇੱਕੋ ਖਾਤੇ ਵਿੱਚ ਦੋਵੇਂ ਕੋਟੇ ਮਿਲਣ ਤੇ ਕੰਮ ਜਾਰੀ ਰੱਖੋ।|ਉਡੀਕ ਵਿੱਚ|ਸੈਟਿੰਗ ਸੁਰੱਖਿਅਤ ਨਹੀਂ ਹੋਈ
ur|کام خودکار طور پر جاری رکھیں|ایک ہی اکاؤنٹ میں دونوں کوٹے دستیاب ہوتے ہی کام جاری رکھیں۔|منتظر|ترتیب محفوظ نہیں ہوئی
si|කාර්ය ස්වයංක්‍රීයව නැවත අරඹන්න|එකම ගිණුමක සීමා දෙකම ලැබුණු විට ඉදිරියට යන්න.|රැඳී සිටී|සැකසුම සුරැකිය නොහැක
am|ስራዎችን በራስ ሰር ቀጥል|ሁለቱም ኮታዎች በአንድ መለያ ሲገኙ ቀጥል።|በመጠበቅ ላይ|ቅንብሩ አልተቀመጠም
kab|Kemmel tawuri s wudem awurman|Kemmel ticki llan sin n tilisa deg yiwen n umiḍan.|Yettraǧu|Ur yezmir ara ad isekles aseɣwer
km|បន្តកិច្ចការដោយស្វ័យប្រវត្តិ|បន្តនៅពេលកូតាទាំងពីរមានក្នុងគណនីតែមួយ។|កំពុងរង់ចាំ|មិនអាចរក្សាទុកការកំណត់
lo|ສືບຕໍ່ວຽກອັດຕະໂນມັດ|ສືບຕໍ່ເມື່ອທັງສອງໂຄຕາມີຢູ່ໃນບັນຊີດຽວກັນ.|ລໍຖ້າ|ບັນທຶກບໍ່ໄດ້
my|အလုပ်များ အလိုအလျောက် ဆက်လုပ်ရန်|အကောင့်တစ်ခုတွင် ကန့်သတ်ချက်နှစ်ခုစလုံး ရရှိပါက ဆက်လုပ်ရန်။|စောင့်နေသည်|ဆက်တင် မသိမ်းနိုင်ပါ
dv|މަސައްކަތް އޮޓޯއިން ކުރިއަށް ގެންދޭ|އެއް އެކައުންޓެއްގައި ދެ ހައްދު ލިބުމުން ކުރިއަށް ގެންދޭ.|މަޑުކުރަނީ|ސޭވް ނުކުރެވުނު
dz|ལཱ་རང་བཞིན་གྱིས་འཕྲོ་མཐུད།|རྩིས་ཁྲ་གཅིག་ནང་ཚད་གཉིས་ཆ་ར་ཐོབ་ད་འཕྲོ་མཐུད།|བསྒུག་ཡོད།|སྲུང་མ་ཚུགས།
`
    .trim()
    .split("\n")
    .map((line) => {
      const [id, resume, resumeHint, waiting, saveFailed] = line.split("|")
      if (!saveFailed) throw Error(id)
      return [id, { resume, resumeHint, waiting, saveFailed }]
    }),
)
const folder = new URL("./gui/locales/", import.meta.url)
mkdirSync(folder, { recursive: true })
const seen = new Set()
for (const line of messages.trim().split("\n")) {
  const [id, ...values] = line.split("|")
  if (seen.has(id) || values.length !== keys.length || values.some((v) => !v.trim())) throw Error(id)
  seen.add(id)
  const catalog = Object.fromEntries(keys.map((k, i) => [k, values[i]]))
  if (!resetFailed[id]) throw Error(id)
  catalog.resetFailed = resetFailed[id]
  if (!resumeMessages.has(id)) throw Error(id)
  Object.assign(catalog, resumeMessages.get(id))
  writeFileSync(new URL(id + ".json", folder), JSON.stringify(catalog, null, 2) + "\n")
}
console.log(`${seen.size} locales`)
