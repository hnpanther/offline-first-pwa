const fa = {
  app: {
    name: 'ثبت داده‌های میدانی',
    shortName: 'ثبت داده‌های میدانی',
    updateReady: 'نسخهٔ جدید برنامه آماده است. کارهای ذخیره‌شده حفظ می‌شوند.',
    updateNow: 'به‌روزرسانی',
    updating: 'در حال به‌روزرسانی...'
  },
  nav: {
    dashboard: 'داشبورد',
    settings: 'تنظیمات',
    logSheets: 'لاگ شیت‌ها',
    logSheetActive: 'لاگ شیت‌های باز',
    logSheetHistory: 'سوابق لاگ شیت‌ها',
    forms: 'فرم‌های میدانی',
    formActive: 'فرم‌های باز',
    formHistory: 'سوابق فرم‌ها',
    nfcInspect: 'بازرسی تگ NFC',
    deviceCheck: 'بررسی سخت‌افزار دستگاه',
    formVerify: 'استعلام فرم / مجوز'
  },
  forms: {
    title: 'فرم‌های میدانی',
    fillable: 'فرم‌های قابل پر کردن',
    myDrafts: 'پیش‌نویس‌های من',
    mySubmitted: 'ارسال‌شده‌ها',
    historyTitle: 'سوابق فرم‌ها',
    historyEmpty: 'فرم ارسال‌شده، تأییدشده یا باطل‌شده‌ای در سوابق نیست.',
    statusApproved: 'تأیید شده',
    statusAwaitingApproval: 'در انتظار تأیید',
    approvalRequiredNotice: 'این فرم پس از ارسال باید توسط سرپرست واحد تأیید شود و تا آن زمان معتبر نیست.',
    statusVoided: 'باطل شده',
    emptyCatalog: 'فرمی برای پر کردن در دسترس نیست.',
    emptyDrafts: 'پیش‌نویس ذخیره‌شده‌ای ندارید.',
    newDraft: 'پر کردن فرم',
    continueDraft: 'ادامه پیش‌نویس',
    saveDraft: 'ذخیره پیش‌نویس',
    submitFinal: 'ارسال نهایی',
    submitting: 'در حال ثبت…',
    saving: 'در حال ذخیره…',
    draftSaved: 'پیش‌نویس ذخیره شد.',
    discardDraft: 'لغو پیش‌نویس',
    discarding: 'در حال لغو…',
    draftDiscarded: 'پیش‌نویس لغو شد.',
    discardWhileSending: 'ارسال نهایی این فرم در جریان است. پس از مشخص شدن نتیجه دوباره تلاش کنید.',
    serverId: 'شناسه سرور',
    submittedLocal: 'فرم برای ارسال ثبت شد و با اتصال بعدی همگام می‌شود.',
    unusedCaptures:
      '{{files}} روی این تبلت در هیچ پاسخی استفاده نشده است و با ارسال نهایی پاک می‌شود. ' +
      'اگر آن را لازم دارید، انصراف دهید و در همان فیلد انتخابش کنید.',
    subjectUnit: 'واحد محل مشاهده',
    reporterUnit: 'واحد گزارش‌دهنده',
    pickSubject: 'واحد محل مشاهده را انتخاب کنید',
    pickReporter: 'واحد گزارش‌دهنده را انتخاب کنید',
    readOnly: 'فقط مشاهده',
    statusDraft: 'پیش‌نویس',
    statusConflict: 'نیاز به بررسی',
    refusedNotice: (count: number) =>
      `${count} فرم شما به سرور نرسیده و نیاز به بررسی دارد. پاسخ‌ها روی این دستگاه محفوظ است؛ فرم را باز کنید و دلیل را ببینید.`,
    refusedOpen: 'مشاهده',
    statusSubmitted: 'ارسال‌شده',
    statusSynced: 'همگام‌شده',
    statusPending: 'در انتظار ارسال',
    statusFailed: 'خطا در ارسال',
    validationBlocked: 'ارسال نهایی ممکن نیست تا فیلدهای الزامی تکمیل شوند.',
    offlineReady: 'فهرست‌های مرجع برای کار آفلاین آماده‌اند.',
    offlineNotReady: 'برخی فهرست‌های مرجع هنوز روی دستگاه نیستند؛ با اتصال همگام‌سازی کنید یا کد را دستی وارد کنید.',
    backToList: 'بازگشت به فهرست',
    noUnits: 'واحد موضوعی برای این فرم تعریف نشده است.',
    authorUnknown:
      'شناسهٔ کاربری شما هنوز از سرور دریافت نشده است و فرم بدون ثبت‌کننده ذخیره نمی‌شود. به شبکه وصل شوید و دوباره تلاش کنید.',
    saveRefused: {
      discarded: 'این پیش‌نویس لغو شده است و تغییر آن ذخیره نمی‌شود. برای ادامه، فرم تازه‌ای شروع کنید.',
      finalized: 'این فرم پیش‌تر ثبت نهایی شده و این تغییر ذخیره نشد. صفحه را دوباره باز کنید.',
      changed: 'این پیش‌نویس در پنجرهٔ دیگری تغییر کرده است. چیزی ذخیره نشد؛ دو نسخه را مقایسه کنید.',
      gone: 'این پیش‌نویس دیگر روی این دستگاه نیست و تغییر شما ذخیره نشد. پاسخ‌ها را در یک فرم تازه وارد کنید.'
    },
    serverRemoved:
      'سرور دیگر این فرم را ندارد: یا روی دستگاه دیگری لغو شده، یا پس از بازیابی نسخهٔ پشتیبان از بین رفته است. پاسخ‌ها روی این دستگاه محفوظ‌اند و خودکار ارسال نمی‌شوند.',
    continueRemoved: 'ثبت این پاسخ‌ها به‌عنوان پیش‌نویس تازه',
    continueRemovedConfirm: 'یک پیش‌نویس تازه با همین پاسخ‌ها ساخته می‌شود. اگر این فرم را خودتان لغو کرده‌اید، نیازی به این کار نیست. ادامه می‌دهید؟',
    removedContinued: 'پیش‌نویس تازه ساخته شد. برای ثبت، ارسال نهایی را بزنید.',
    removedFilesMissing: 'پیش‌نویس تازه ساخته شد، اما بعضی پیوست‌ها دیگر روی این دستگاه نیستند. آن‌ها را دوباره ثبت کنید.',
    statusRemoved: 'روی سرور نیست',
    historyStale: 'فهرست فرم‌ها از سرور به‌روز نشد. دوباره همگام‌سازی کنید؛ اگر تکرار شد به پشتیبانی خبر دهید.',
    compareStored: 'نسخهٔ ذخیره‌شده روی این دستگاه با آنچه اینجا می‌بینید فرق دارد:',
    keepMine: 'ذخیرهٔ پاسخ‌های من به‌جای نسخهٔ ذخیره‌شده',
    useStored: 'استفاده از نسخهٔ ذخیره‌شده',
    underCorrection: 'سرور این فرم را نپذیرفته است. پاسخ‌ها را اصلاح و ذخیره کنید؛ تا آن زمان چیزی ارسال نمی‌شود.',
    statusCorrection: 'نیازمند اصلاح',
    unattributedTitle: 'فرم‌های بدون ثبت‌کننده',
    unattributedHint: 'ثبت‌کنندهٔ این فرم‌ها معلوم نیست، پس ارسال نمی‌شوند. فقط فرمی را که خودتان پر کرده‌اید به نام خود ثبت کنید.',
    claim: 'این فرم را من پر کرده‌ام',
    claimConfirm: 'این فرم با نام شما به سرور ارسال می‌شود. ادامه می‌دهید؟'
  },
  auth: {
    loginTitle: 'ورود به سیستم',
    loginSubtitle: 'با نام کاربری و رمز عبور وارد شوید',
    username: 'نام کاربری',
    password: 'رمز عبور',
    login: 'ورود',
    loggingIn: 'در حال ورود...',
    logout: 'خروج',
    bindingPending:
      'شناسه کاربری شما هنوز از سرور دریافت نشده است. کارهای ذخیره‌شده روی دستگاه کاملاً قابل استفاده‌اند، اما ارسال به سرور و به‌روزرسانی کارتابل تا برقراری ارتباط متوقف است. با اتصال مجدد، خودکار ادامه پیدا می‌کند.',
    sessionEnded:
      'نشست شما به پایان رسیده است. ممکن است زمان آن منقضی شده باشد یا از پنل ادمین ابطال شده باشد یا روی دستگاه دیگری وارد شده باشید. دوباره وارد شوید.',
    // Backend V28 — the offline-session ceiling. Nothing is deleted by a lock; the sentence says so.
    offlineLockedLimit:
      'برنامه قفل شد: این دستگاه مدت طولانی به سرور وصل نشده است. برای ادامه به شبکه وصل شوید و دوباره وارد شوید. کارهای ذخیره‌شده و ارسال‌نشده روی دستگاه مانده‌اند و پس از ورود ارسال می‌شوند.',
    offlineLockedClock:
      'برنامه قفل شد: ساعت این دستگاه از آخرین تماس با سرور عقب‌تر است. ساعت دستگاه را درست کنید، به شبکه وصل شوید و دوباره وارد شوید. کارهای ذخیره‌شده روی دستگاه مانده‌اند.',
    // Backend V55 (issue R-13) — the sign-in token expired, online or not.
    offlineLockedToken:
      'زمان نشست شما به پایان رسید. برای ادامه به شبکه وصل شوید و دوباره وارد شوید. کارهای ذخیره‌شده و ارسال‌نشده روی دستگاه مانده‌اند و پس از ورود ارسال می‌شوند.',
    sessionEndsSoon: (when: string) =>
      `نشست شما ساعت ${when} به پایان می‌رسد. کارهای باز را ذخیره کنید؛ پس از آن برای ادامه باید با اتصال به شبکه دوباره وارد شوید. هیچ داده‌ای پاک نمی‌شود.`,
    offlineLockSoon: (when: string) =>
      `این دستگاه مدتی است به سرور وصل نشده. اگر تا ${when} به شبکه وصل نشوید، برنامه قفل می‌شود و برای ادامه باید دوباره وارد شوید. هیچ داده‌ای پاک نمی‌شود.`,
    // Backend V28 — a revoke found by the device-status watch, enrolment enforced, no wipe ordered.
    deviceRevokedSignedOut:
      'مجوز این دستگاه لغو شده است و از حساب خارج شدید. کارهای ذخیره‌شده روی دستگاه مانده‌اند؛ برای ارسال آن‌ها دستگاه باید از نو ثبت شود.',
    // Backend V28 — wipe on revoke.
    deviceWiped:
      'به دستور مدیر سامانه، همهٔ داده‌های این برنامه از این دستگاه پاک شد و ثبت دستگاه لغو شده است. برای استفادهٔ دوباره، دستگاه باید از نو ثبت شود.',
    deviceWipeBlocked:
      'پاک‌سازی داده‌های این دستگاه به دستور مدیر سامانه کامل نشد، چون برنامه در پنجرهٔ دیگری باز است. همهٔ پنجره‌ها و زبانه‌های این برنامه را ببندید و دوباره باز کنید.',
    // Backend V86 — the picture before the password, where the site asks tablets for one.
    captcha: {
      picture: 'تصویر پنج رقم',
      label: 'رقم‌های تصویر',
      renew: 'تصویر جدید',
      again: 'تلاش دوباره',
      failed: 'تصویر ورود از سرور دریافت نشد.'
    },
    // Backend V82 — the one-time code after the password.
    code: {
      sentTo: 'کد ۶ رقمی فرستاده شد به',
      label: 'کد ورود',
      valid: (left: string) => `اعتبار کد: ${left}`,
      expired: 'اعتبار کد تمام شد؛ بازگردید و دوباره وارد شوید.',
      resend: 'ارسال دوبارهٔ کد',
      resendIn: (left: string) => `ارسال دوبارهٔ کد (${left})`,
      resent: 'کد تازه ارسال شد. کد قبلی دیگر کار نمی‌کند.',
      back: 'بازگشت',
      failed: 'ارسال کد ممکن نشد.'
    },
    server: {
      checking: 'در حال بررسی دسترسی به سرور…',
      reachable: 'سرور در دسترس است',
      unreachable: 'سرور در دسترس نیست'
    }
  },
  device: {
    title: 'ثبت این دستگاه',
    intro:
      'این دستگاه هنوز برای ورود ثبت نشده است. «درخواست ثبت» را بزنید؛ یک شماره نمایش داده می‌شود که باید آن را به مدیر سامانه بگویید.',
    labelField: 'نام دستگاه (اختیاری)',
    labelHint: 'مثلاً «تبلت ۷ واحد ۲» — به مدیر کمک می‌کند دستگاه را بشناسد.',
    request: 'درخواست ثبت',
    requesting: 'در حال ارسال…',
    requestNumber: 'شمارهٔ درخواست این دستگاه',
    codeIntro:
      'این شماره را به مدیر سامانه (حضوری یا تلفنی) بگویید تا کد ثبت هشت‌رقمی را به شما بدهد، سپس کد را اینجا وارد کنید. کد فقط روی همین دستگاه کار می‌کند.',
    codeField: 'کد ثبت',
    confirm: 'ثبت کد',
    confirming: 'در حال بررسی…',
    checkAgain: 'بررسی دوباره',
    attemptsLeft: (n: number) => `${n} تلاش دیگر باقی است.`,
    renewIntro:
      'برای استفادهٔ دوباره از این دستگاه، باید از نو ثبت شود. «درخواست ثبت تازه» یک شمارهٔ جدید می‌سازد که باید دوباره به مدیر سامانه بدهید.',
    renew: 'درخواست ثبت تازه',
    unsupported:
      'ثبت دستگاه فقط روی اتصال امن (HTTPS) یا اپ نصب‌شده ممکن است. با مدیر سامانه تماس بگیرید.',
    approved: 'این دستگاه ثبت شد. حالا «ورود» را بزنید.'
  },
  inbox: {
    myWork: 'کارهای من',
    pickupPool: 'قابل پیک‌آپ',
    teamWork: 'کارهای واحد (سرپرست)',
    claim: 'پیک‌آپ',
    claiming: 'در حال پیک‌آپ...',
    release: 'برگرداندن',
    releasing: 'در حال برگرداندن...',
    open: 'شروع کار',
    refresh: 'بروزرسانی کارتابل',
    lastSync: 'آخرین بروزرسانی',
    assignee: 'مسئول فعلی',
    noAssigned: 'کار باز اختصاص‌یافته‌ای ندارید',
    noAvailable: 'کار قابل پیک‌آپی در واحد شما نیست',
    pickupRequiresOnline: 'این عمل فقط در حالت آنلاین امکان‌پذیر است',
    claimFailed: 'پیک‌آپ ناموفق بود',
    releaseFailed: 'برگرداندن کار ناموفق بود',
    assignTitle: 'انتساب به اپراتور',
    reassignTitle: 'بازانتساب به اپراتور',
    assign: 'انتساب',
    assigning: 'در حال انتساب...',
    assignConfirm: 'تأیید انتساب',
    assignFailed: 'انتساب ناموفق بود',
    selectOperator: 'انتخاب اپراتور',
    offlineDraft: 'پیش‌نویس محلی — برای کارتابل به‌روز آنلاین شوید',
    completedPendingSync: 'تکمیل شده — در انتظار ارسال',
    offlineHint:
      'اتصال به سرور برقرار نیست (شبکه قطع یا سرور در دسترس نیست). فقط کارهای ذخیره‌شده روی دستگاه قابل ادامه است.',
    serverUnavailableCached:
      'سرور در دسترس نیست — آخرین کارتابل ذخیره‌شده و کارهای محلی نمایش داده می‌شوند.',
    serverUnavailableNoCache:
      'سرور در دسترس نیست. کارهای محلی روی دستگاه قابل ادامه است.',
    fetchFailed: 'خطا در دریافت کارتابل'
  },
  nfc: {
    title: 'شناسایی Asset',
    startScan: 'شروع اسکن NFC',
    stopScan: 'توقف اسکن',
    scanning: 'در حال اسکن...',
    waitingForTag: 'تگ NFC را نزدیک کنید',
    tagDetected: 'تگ شناسایی شد',
    notSupported: 'NFC در این دستگاه پشتیبانی نمی‌شود',
    permissionDenied: 'دسترسی به NFC رد شد',
    error: 'خطا در خواندن تگ NFC',
    serialNumber: 'شناسه تگ',
    manualEntry: 'ورود دستی شناسه',
    // Says *why*, because the operator cannot fix this themselves and the old wording sent
    // them to a Settings screen that no longer has the switch.
    manualEntryDisabled: 'ورود دستی شناسه تگ برای سطح دسترسی شما مجاز نیست',
    continueWithTag: 'ادامه با این تگ',
    tagNotRegistered: 'این تگ در سیستم ثبت نشده است. ابتدا آن را در بخش مدیریت ثبت کنید.',
    tagLookupError: 'خطا در بارگذاری اطلاعات Asset'
  },
  form: {
    cancel: 'انصراف',
    required: 'این فیلد الزامی است',
    notes: 'یادداشت',
    operatorName: 'نام اپراتور',
    location: 'محل',
    success: 'اطلاعات با موفقیت ذخیره شد',
    draftSaved: 'پیش‌نویس ذخیره شد',
    approvedAndQueued: 'تأیید شد و در صف ارسال قرار گرفت',
    error: 'خطا در ذخیره اطلاعات',
    saving: 'در حال ذخیره...'
  },
  logSheet: {
    templates: 'قالب‌های لاگ شیت',
    template: 'قالب لاگ شیت',
    addTemplate: 'ایجاد قالب',
    editTemplate: 'ویرایش قالب',
    templateName: 'نام قالب',
    templateDesc: 'توضیحات (اختیاری)',
    scopeType: 'محدوده',
    scopeLocation: 'مکان',
    scopeSystem: 'سیستم',
    scopeMainFunction: 'فانکشن اصلی',
    selectScope: 'انتخاب محدوده',
    noTemplates: 'هیچ قالبی تعریف نشده',
    createFromTemplate: 'ایجاد لاگ شیت',
    list: 'لاگ شیت‌ها',
    fill: 'تکمیل لاگ شیت',
    draft: 'پیش‌نویس',
    submitted: 'ارسال شده',
    submit: 'ثبت نهایی لاگ شیت',
    revertToDraft: 'بازگشت به پیش‌نویس',
    revertToDraftHint: 'کار از صف ارسال خارج می‌شود و می‌توانید دوباره ویرایش کنید.',
    // Progress reporting — what the supervisor can already see of a round still being walked.
    progressSyncedAt: 'آخرین ارسال پیشرفت به سرور',
    progressPending: 'پیشرفت این کار هنوز به سرور ارسال نشده است.',
    submitOfflineHint: 'سرور در دسترس نیست. کار روی همین دستگاه نگه داشته می‌شود و با اتصال به سرور خودکار ارسال می‌شود.',
    progressOffline: 'در حالت آفلاین، پیشرفت پس از اتصال به سرور ارسال می‌شود.',
    correctAndResubmit: 'اصلاح مقادیر و ارسال مجدد',
    correctAndResubmitHint:
      'سرور این ثبت را به دلیل ناقص بودن مقادیر نپذیرفت. با زدن این دکمه کار دوباره قابل ویرایش می‌شود؛ فیلدهای گفته‌شده در پیام بالا را تکمیل کنید و دوباره ثبت نهایی بزنید. ارسال دوباره بدون تغییر مقادیر فایده‌ای ندارد و همان پاسخ را می‌گیرد.',
    revertToDraftSuccess: 'کار به حالت پیش‌نویس برگشت.',
    continueReopened: 'ادامه‌ی کار',
    continueReopenedHint:
      'سرپرست این کار را با مهلت جدید بازگشایی کرده است. با زدن این دکمه، کار دوباره به پیش‌نویس برمی‌گردد و مقادیر واردشده حفظ می‌شود؛ پس از اصلاح، دوباره «ثبت نهایی» را بزنید.',
    continueReopenedSuccess: 'کار دوباره قابل ویرایش شد. پس از اصلاح، «ثبت نهایی» را بزنید.',
    continueReopenedRequiresOnline:
      'برای ادامه‌ی این کار باید به سرور دسترسی داشته باشید؛ بازگشایی باید از سرور تأیید شود.',
    continueReopenedFailed: 'بررسی وضعیت این کار روی سرور ناموفق بود. دوباره تلاش کنید.',
    recheckAssignment: 'بررسی مجدد انتساب',
    recheckAssignmentRestored: 'کار دوباره به شما انتساب داده شد. می‌توانید ادامه دهید.',
    recheckAssignmentSynced: 'کار با موفقیت به سرور ارسال شد.',
    recheckAssignmentSyncFailed: 'انتساب برگشت، اما ارسال به سرور ناموفق بود.',
    recheckAssignmentStillRevoked: 'این کار هنوز در کارتابل شما نیست.',
    revokedAssignmentHint:
      'این کار از شما گرفته شده است. داده‌های واردشده روی دستگاه حفظ شده‌اند. در صورت انتساب مجدد، «بررسی مجدد انتساب» را بزنید.',
    saveDraft: 'ذخیره پیش‌نویس',
    noAssets: 'هیچ Asset ای در این محدوده یافت نشد',
    noLogSheets: 'هیچ لاگ شیتی ثبت نشده',
    deleteConfirm: 'آیا از حذف این لاگ شیت مطمئن هستید؟',
    assetValues: 'مقادیر Asset',
    scopeSummary: 'محدوده',
    producedAt: 'تاریخ تولید',
    serverId: 'شناسه لاگ شیت',
    nfcTag: 'شناسه NFC',
    reportNfcFault: 'اعلام خرابی NFC',
    reportNfcFaultHint:
      'اگر تگ NFC این Asset خراب، کنده‌شده یا اصلاً نصب نشده — یا NFC خود دستگاه کار نمی‌کند — این گزارش را ثبت کنید تا بتوانید بدون اسکن، اطلاعات را به‌صورت دستی وارد کنید.',
    nfcFaultReasonLabel: 'توضیحات (اختیاری)',
    nfcFaultSubmit: 'ثبت گزارش',
    nfcFaultSubmitted: 'گزارش خرابی NFC ثبت شد. اکنون می‌توانید این Asset را به‌صورت دستی تکمیل کنید.',
    manualEntryUnlocked: 'ثبت دستی',
    manualEntryUnlockedHint: 'برای این Asset گزارش خرابی NFC ثبت شده و ثبت دستی (بدون اسکن) باز است.',
    /*
     * One message for every way a scan can fail verification: unreadable Record 1, a serial
     * that does not match, or an asset with no serial recorded.
     *
     * Deliberately says nothing about WHICH check failed. The old messages named the
     * mechanism — "the chip serial does not match", "no serial is recorded for this asset" —
     * which is a map of how verification works, handed to whoever is holding the tag. Someone
     * who knows the serial is what fails knows to look for a tag whose serial does match.
     * The operator's next step is identical in all three cases (tell an administrator), so
     * there is nothing they lose by not being told.
     *
     * The one failure that stays specific is a *valid* tag that simply is not on this sheet:
     * that is a routing mistake the operator can act on themselves, and it reveals nothing.
     */
    nfcVerificationFailed:
      'اطلاعات این تگ صحیح نیست. در صورت مشکل با مدیر سامانه تماس بگیرید.',
    entryCreatedAt: 'تاریخ ثبت',
    entryUpdatedAt: 'آخرین ویرایش'
  },
  sync: {
    pending: 'در انتظار ارسال',
    syncing: 'در حال همگام‌سازی...',
    synced: 'همگام‌سازی شد',
    failed: 'خطا در همگام‌سازی',
    lastSync: 'آخرین همگام‌سازی',
    pendingCount: '{{count}} رکورد در انتظار',
    // Finished work the server refused: nothing sends it again until the operator opens it.
    refusedCount: '{{count}} مورد پذیرفته نشد',
    // Work that waits here because this account may no longer send its kind.
    blockedCount: '{{count}} مورد بدون مجوز ارسال',
    manualSync: 'همگام‌سازی دستی',
    online: 'آنلاین',
    offline: 'آفلاین',
    serverUnreachable: 'سرور در دسترس نیست',
    expired: 'مهلت تکمیل گذشته — سینک ممکن نیست',
    superseded: 'ثبت‌شده توسط دیگری — سینک ممکن نیست'
  },
  settings: {
    title: 'تنظیمات',
    connection: 'اتصال به سرور',
    nfcSection: 'تنظیمات NFC',
    serverUrl: 'آدرس سرور',
    // The address of the nginx tablets open — never Spring's host and port, which is what the old
    // example (http://…:8081) taught, and which the packaged app cannot reach at all.
    serverUrlHint:
      'آدرسی که تبلت‌ها با آن به سرور وصل می‌شوند، مثلاً https://abc.com — نه آدرس و پورت Spring. تغییر آدرس سرور باعث خروج از حساب می‌شود.',
    serverUrlFollowsPage:
      'نسخهٔ مرورگر همیشه به همان آدرسی وصل می‌شود که برنامه با آن باز شده است، پس این آدرس اینجا تغییر نمی‌کند. برای اتصال به آدرس دیگر، برنامه را با همان آدرس باز کنید.',
    serverUrlChecking: 'در حال بررسی سرور…',
    // Refused, not warned: once saved, nobody could log in on this device to change it back.
    serverUrlUnreachable:
      'سرور در این آدرس پاسخ نداد و آدرس ذخیره نشد؛ اگر ذخیره می‌شد، دیگر نمی‌شد روی این دستگاه وارد شد. آدرس، شبکه و گواهی سرور را بررسی کنید و دوباره تلاش کنید.',
    serverUrlChangeConfirm: (current: string, next: string) =>
      `با تغییر آدرس سرور، از حساب خود خارج می‌شوید و باید دوباره وارد شوید.\n\nآدرس فعلی: ${current}\nآدرس جدید: ${next}\n\nادامه می‌دهید؟`,
    syncInterval: 'فاصله همگام‌سازی (ثانیه)',
    serverPolicyTitle: 'قواعد تعیین‌شده توسط سرور',
    serverPolicyHint:
      'این موارد روی سرور تعیین می‌شوند و در این دستگاه قابل تغییر نیستند. با هر بار اتصال به سرور به‌روزرسانی می‌شوند.',
    policyOn: 'فعال',
    policyOff: 'غیرفعال',
    adminOnly: 'تغییر این گزینه فقط برای مدیر سامانه امکان‌پذیر است.',
    strictSerialMatch: 'بررسی سریال تراشه هنگام اسکن لاگ شیت',
    strictSerialMatchHint:
      'علاوه بر محتوای Record 1، سریال سخت‌افزاری تراشه هم باید با سریال ثبت‌شده روی دارایی یکسان باشد. محتوای Record 1 قابل کپی روی هر تگ خامی است، پس بررسی سریال همان چیزی است که به «تگ درست را اسکن کردم» معنا می‌دهد.',
    manualTagEntry: 'ورود دستی شناسه تگ NFC',
    manualTagEntryHint:
      'وقتی فعال باشد، کاربری که دسترسی «ورود دستی تگ» دارد می‌تواند به‌جای اسکن، شناسه تگ را تایپ کند. این کلید و آن دسترسی با هم لازم‌اند: اگر اینجا غیرفعال باشد هیچ کاربری — حتی مدیر — نمی‌تواند تگ را دستی وارد کند.',
    manualTagEntryYou: 'برای شما در این دستگاه',
    assetHistory: 'نمایش سابقهٔ تجهیز',
    assetHistoryHint:
      'دورها و فرم‌های قبلی تجهیز و قرائت قبلی هر پارامتر، برای شما. هشدارهای باز و وضعیت تجهیز همیشه دیده می‌شوند.',
    documentsShown: 'نمایش مستندات',
    documentsShownHint: 'اسناد مرجع قالب، تجهیز، کلاس و فرم، برای شما.',
    imageAnnotation: 'علامت‌گذاری روی عکس پیش از ذخیره',
    imageAnnotationHint:
      'پس از گرفتن عکس، پیش‌نمایش باز می‌شود و می‌توانید روی تصویر خط، فلش، کادر یا متن اضافه کنید. تصویر نهایی با همان علامت‌ها ذخیره و ارسال می‌شود.',
    // Backend roadmap §41 — how long a round stays on this tablet. Shown, never edited here.
    syncedRetention: 'نگهداری راند ارسال‌شده روی این دستگاه',
    syncedRetentionHint:
      'راندی که سرور آن را پذیرفته، این مدت در «سابقه» می‌ماند و سپس از این دستگاه پاک می‌شود. خود راند روی سرور می‌ماند.',
    unsyncedPurge: 'پاک‌کردن خودکار راند ارسال‌نشده',
    unsyncedPurgeHint:
      'راندی که به سرور نرسیده — رد شده، یا پیش‌نویسی که مهلتش گذشته — ممکن است تنها نسخه‌ی خوانش‌ها باشد. فقط وقتی خودکار پاک می‌شود که مدیر آن را روی سرور روشن کرده باشد.',
    retentionHours: (hours: number) => `${hours} ساعت`,
    unsyncedPurgeAfter: (hours: number) => `فعال — پس از ${hours} ساعت`,
    unsyncedPurgeNever: 'غیرفعال — هرگز',
    unsyncedPurgeLegacy: 'فعال — پس از ۷ روز (پیش‌نویس منقضی: ۲۴ ساعت)',
    retentionNotReceived: 'هنوز از سرور دریافت نشده؛ قاعده‌ی پیش‌فرض همین نسخه از برنامه',
    // Backend V77 — the hard age ceiling. Shown, never edited here.
    maxDataAge: 'سقف عمر دیتا روی این دستگاه',
    maxDataAgeHint:
      'هر راند، فرم و فایلی که این مدت دست نخورده باشد از این دستگاه پاک می‌شود، حتی اگر هنوز به سرور نرسیده باشد. از سه روز قبل هشدار داده می‌شود. مدیر آن را روی سرور تنظیم می‌کند.',
    maxDataAgeAfter: (days: number) => `فعال — پس از ${days} روز`,
    // Backend V28 — the offline-session ceiling. Shown, never edited here.
    offlineSessionLimit: 'قفل برنامه پس از مدت طولانی بدون اتصال به سرور',
    offlineSessionLimitHint:
      'اگر این دستگاه این مدت هیچ پاسخی از سرور نگیرد، برنامه قفل می‌شود و برای ادامه باید با شبکه دوباره وارد شد. هیچ داده‌ای پاک نمی‌شود. مدیر آن را روی سرور تنظیم می‌کند.',
    offlineSessionLimitAfter: (hours: number) => `فعال — پس از ${hours} ساعت بدون اتصال`,
    offlineSessionLimitOff: 'غیرفعال',
    serverClockOffset: 'اختلاف ساعت این دستگاه با سرور',
    serverClockOffsetHint:
      'مهلت‌ها و زمان تکمیل با ساعت سرور حساب می‌شوند؛ این مقدار در هر اتصال دوباره اندازه گرفته می‌شود.',
    serverClockUnmeasured: 'هنوز اندازه گرفته نشده',
    serverClockOffsetValue: (minutes: number) =>
      minutes === 0 ? 'کمتر از یک دقیقه' : minutes > 0 ? `${minutes} دقیقه عقب` : `${-minutes} دقیقه جلو`,
    displaySection: 'نمایش و چرخش صفحه',
    screenOrientation: 'جهت صفحه',
    screenOrientationAuto: 'خودکار (بر اساس چرخش دستگاه)',
    screenOrientationPortrait: 'عمودی (قفل‌شده)',
    screenOrientationLandscape: 'افقی (قفل‌شده)',
    screenOrientationHint:
      'این تنظیم روی همین دستگاه ذخیره می‌شود و با حساب کاربری همگام نمی‌شود؛ چون به نحوه نصب همان تبلت یا گوشی بستگی دارد. پس از بستن و باز کردن برنامه هم باقی می‌ماند.',
    screenOrientationUnsupported:
      'این مرورگر قفل جهت صفحه را پشتیبانی نمی‌کند. قفل کردن معمولاً فقط در نسخه نصب‌شده (PWA) روی اندروید کار می‌کند؛ در غیر این صورت صفحه آزادانه می‌چرخد.',
    screenOrientationApplied: 'قفل جهت صفحه اعمال شد.',
    screenOrientationAutoActive: 'جهت صفحه آزاد است و با چرخش دستگاه تغییر می‌کند.',
    // The one failure someone can act on, so it says what to do rather than what went wrong.
    screenOrientationNotInstalled:
      'قفل جهت اعمال نشد، چون برنامه در تب مرورگر باز شده است. برنامه را از آیکون نصب‌شده روی صفحهٔ اصلی باز کنید تا قفل جهت کار کند.',
    screenOrientationRefused:
      'این دستگاه اجازهٔ قفل جهت صفحه را نداد و صفحه آزادانه می‌چرخد. اگر قفل چرخش خودِ دستگاه فعال است، آن را بررسی کنید.',
    save: 'ذخیره',
    saved: 'تنظیمات ذخیره شد'
  },
  dashboard: {
    title: 'داشبورد',
    welcome: 'خوش آمدید',
    username: 'نام کاربری',
    fullName: 'نام کامل',
    openLogSheets: 'لاگ‌شیت‌های باز',
    pendingSync: 'در انتظار ارسال',
    // Counts the operator's own final submits, delivered or still on the device — so it must not
    // say «sent» (issue S-17); «در انتظار ارسال» and «همگام‌سازی‌شده» say which.
    todaySubmitted: 'ثبت نهایی امروز',
    syncedCount: 'همگام‌سازی‌شده',
    // Backend V25: rounds whose readings the server has received in no form — not applied, not
    // kept for review. Distinct from «در انتظار ارسال», which is the queue that drains by itself.
    undelivered: 'ارسال‌نشده',
    undeliveredHint:
      'راندهایی که خوانش‌هایشان به هیچ شکلی به سرور نرسیده است. روی این دستگاه نگه داشته می‌شوند؛ تعدادشان برای سرپرست هم گزارش می‌شود.',
    ownStatsHint: 'این آمار فقط مربوط به کارهای خود شماست.',
    quickCollect: 'جمع‌آوری داده',
    drafts: 'پیش‌نویس'
  },
  // Backend roadmap §81. To a person: only their own work. About the device: said as such, no names.
  unsent: {
    atSignOut: (what: string) =>
      `از کارهای شما ${what} هنوز به سرور نرسیده است. خروج چیزی را پاک نمی‌کند: پس از ورود دوبارهٔ خودتان و اتصال به سرور ارسال می‌شود. ` +
      'اگر می‌توانید، پیش از خروج صبر کنید تا ارسال کامل شود.',
    atSignOutDevice: (what: string) =>
      `روی این تبلت ${what} هنوز به سرور نرسیده است. خروج چیزی را پاک نمی‌کند: کار هر کاربر پس از ورود دوبارهٔ همان کاربر و اتصال به سرور ارسال می‌شود.`,
    othersToo: 'کار ارسال‌نشدهٔ کاربران دیگر هم روی این تبلت هست. به شما مربوط نیست و پس از ورود خودشان ارسال می‌شود.',
    onSignInPage: (people: number) =>
      `روی این تبلت کار ارسال‌نشدهٔ ${people.toLocaleString('fa-IR')} کاربر هست. برای ارسال، همان کاربرها وارد شوند.`,
    cardTitle: 'کارهای ارسال‌نشدهٔ این تبلت',
    cardHint: 'کار هر کاربر فقط پس از ورود خودش و اتصال به سرور ارسال می‌شود.',
    cardEmpty: 'همهٔ کارهای این تبلت به سرور رسیده است.',
    owner: 'کاربر',
    waiting: 'در انتظار ارسال',
    unknownUser: 'کاربر دیگر'
  },
  // Backend V77 — the age ceiling, on the login page and the dashboard. «این تبلت» on purpose: the
  // work may be another operator's.
  clock: {
    behind: (seen: string) =>
      `ساعت این تبلت درست نیست. برنامه الان را «${seen} به وقت تهران» می‌بیند. در تنظیمات تبلت اول منطقهٔ زمانی را روی تهران بگذارید، بعد تاریخ و ساعت را درست کنید. سپس به شبکه وصل شوید. تا آن موقع ثبت و ذخیره کار می‌کند، ولی زمان کارها دقیق نیست.`
  },
  dataAge: {
    expiring: (count: number, days: number) =>
      `${count.toLocaleString('fa-IR')} مورد ارسال‌نشده ${days > 1 ? `تا ${days.toLocaleString('fa-IR')} روز دیگر` : 'تا کمتر از یک روز دیگر'} از این تبلت پاک می‌شود. برای ارسال، تبلت را به شبکه وصل کنید و کاربری که آن را ثبت کرده وارد شود.`,
    removed: (count: number) =>
      `${count.toLocaleString('fa-IR')} مورد ارسال‌نشده که مدت آن گذشته بود از این تبلت پاک شد. فهرست آن در نخستین اتصال به سرور گزارش می‌شود.`
  },
  attachments: {
    takePhoto: 'گرفتن عکس',
    recordAudio: 'ضبط صدا',
    stopRecording: 'پایان ضبط',
    none: 'هنوز موردی ثبت نشده است.',
    fromServer: 'از سرور دریافت شد',
    notOnDevice: 'این فایل ثبت شده، ولی نسخه‌ای از آن روی این تبلت نیست.',
    connectToSee: 'برای دیدن آن باید به سرور وصل باشید.',
    removeFile: 'حذف فایل',
    pending: 'در انتظار ارسال',
    synced: 'ارسال شد',
    uploadFailed: 'ارسال ناموفق',
    captureFailed: 'خطا در ثبت فایل.',
    pendingCount: '{{done}} از {{total}} پیوست ارسال شد',
    lowStorage: 'حافظه دستگاه پر است. لطفاً پس از اتصال به سرور و ارسال پیوست‌های در انتظار، دوباره تلاش کنید.',
    rejected: 'رد شد توسط سرور',
    retry: 'تلاش مجدد',
    micBlocked: 'دسترسی به میکروفون برای این برنامه مسدود شده است.',
    micHowToFix: 'راهنمای فعال‌سازی میکروفون',
    micHowToFixSteps: [
      'روی آیکون قفل 🔒 کنار آدرس سایت (یا «تنظیمات سایت» در منوی مرورگر) بزنید.',
      'گزینه «میکروفون» را پیدا کنید و آن را روی «اجازه دادن» بگذارید.',
      'اگر برنامه را روی صفحه اصلی نصب کرده‌اید: تنظیمات اندروید ← برنامه‌ها ← این برنامه ← مجوزها ← میکروفون ← اجازه دادن.',
      'سپس صفحه را ببندید و دوباره باز کنید و روی «ضبط صدا» بزنید.'
    ],
    recordVideo: 'ضبط ویدئو',
    stopVideo: 'پایان ضبط ویدئو',
    limitReached: 'حداکثر {{max}} مورد برای این فیلد مجاز است.',
    truncatedBySize: 'ضبط به دلیل رسیدن به حداکثر حجم مجاز، زودتر متوقف شد. بخش ضبط‌شده ذخیره شد.',
    // Its own message, not a reuse of the size one: the two ask the operator for different
    // things next — a size cut means "record at lower quality or in pieces", a duration cut
    // means "that is the whole clip you may record; take a second one if you need more".
    // {{seconds}} is filled from the server's own ceiling so the number is never a guess.
    truncatedByDuration: 'ضبط به سقف مجاز ({{seconds}} ثانیه) رسید و به‌طور خودکار متوقف و ذخیره شد.',
    annotateTitle: 'بررسی و علامت‌گذاری عکس',
    annotateFree: 'قلم آزاد',
    annotateArrow: 'فلش',
    annotateRect: 'کادر',
    annotateText: 'متن',
    annotateUndo: 'برگرداندن',
    annotateRedo: 'انجام دوباره',
    annotateClear: 'پاک کردن همه علامت‌ها',
    annotateWidth: 'ضخامت',
    annotateTextLabel: 'متن روی تصویر',
    annotateTextAdd: 'افزودن',
    annotateRetake: 'گرفتن دوباره',
    annotateSave: 'ذخیره با علامت‌ها',
    annotateSavePlain: 'ذخیره بدون تغییر',
    annotateLoadFailed: 'نمایش تصویر ممکن نشد.',
    annotateSaveFailed: 'ذخیره تصویر علامت‌گذاری‌شده ناموفق بود. دوباره تلاش کنید.',
    limitsTitle: 'محدودیت پیوست‌ها',
    limitsHint: 'این مقادیر توسط مدیر در پنل وب تعیین می‌شوند و در این دستگاه قابل تغییر نیستند. با هر بار اتصال به سرور به‌روزرسانی می‌شوند.',
    limitImages: 'حداکثر تعداد تصویر در هر فیلد',
    limitAudios: 'حداکثر تعداد صوت در هر فیلد',
    limitVideos: 'حداکثر تعداد ویدئو در هر فیلد',
    limitAudioSeconds: 'حداکثر مدت صوت (ثانیه)',
    limitVideoSeconds: 'حداکثر مدت ویدئو (ثانیه)',
    qualityPhoto: 'کیفیت عکس',
    qualityVideo: 'کیفیت ویدئو',
    qualityAudio: 'کیفیت صوت',
    qualityLevel: { LOW: 'کم‌حجم', STANDARD: 'استاندارد', HIGH: 'بالا' },
    micNoteVsPhoto:
      'گرفتن عکس به مجوز جداگانه نیاز ندارد، چون دوربین دستگاه را باز می‌کند؛ ولی ضبط صدا حتماً به مجوز میکروفون در مرورگر نیاز دارد.'
  },
  // Roadmap §32: the signature field. The device draws and stores a PNG; who signed, when it was
  // stamped and whether it still covers the answers are decided by the server on sync.
  signature: {
    sign: 'امضا کنید',
    resign: 'امضای دوباره',
    accept: 'ثبت امضا',
    clear: 'پاک کردن صفحه',
    cancel: 'انصراف',
    remove: 'حذف امضا',
    drawHere: 'در کادر زیر امضا کنید.',
    signed: 'امضا شده',
    signedAt: 'زمان امضا',
    unsigned: 'هنوز امضا نشده است.',
    notOnDevice: 'تصویر امضا روی این دستگاه نیست؛ با اتصال به شبکه نمایش داده می‌شود.',
    saveFailed: 'امضا ذخیره نشد.',
    hint: 'امضا به پاسخ‌هایی که پوشش می‌دهد گره می‌خورد؛ اگر بعداً یکی از آن‌ها تغییر کند، امضا «پیش از تغییر» نمایش داده می‌شود.',
    staleForm: 'پاسخ‌های این فرم پس از امضا تغییر کرده‌اند — امضا پیش از تغییر پاسخ‌ها گرفته شده است.',
    staleRound: 'پاسخ‌ها یا مقادیر دارایی‌های این کار پس از امضا تغییر کرده‌اند — امضا پیش از این تغییرات گرفته شده است.',
    resignHint: 'در صورت نیاز «امضای دوباره» را بزنید.',
    valid: 'امضا با پاسخ‌های فعلی مطابقت دارد.'
  },
  nfcInspect: {
    title: 'بازرسی تگ NFC',
    subtitle: 'محتوای خام تگ را می‌خواند و در صورت ثبت‌شدن، اطلاعات دارایی را از سرور می‌گیرد',
    adminOnly: 'این ابزار فقط برای مدیران سامانه در دسترس است.',
    onlineOnly: 'این ابزار نیاز به اتصال آنلاین به سرور دارد. لطفاً اتصال دستگاه را بررسی کنید.',
    unsupported: 'این مرورگر از Web NFC پشتیبانی نمی‌کند. از کروم روی اندروید استفاده کنید.',
    startScan: 'شروع اسکن',
    stopScan: 'توقف اسکن',
    scanning: 'تگ را نزدیک دستگاه نگه دارید…',
    clear: 'پاک کردن',
    rawTitle: 'داده خام تگ',
    rawHint: 'خروجی کامل به‌صورت JSON',
    copy: 'کپی JSON',
    copied: 'کپی شد',
    resolvedTagId: 'شناسه استخراج‌شده از تگ (همان روشی که اسکن لاگ‌شیت استفاده می‌کند)',
    assetTitle: 'دارایی متناظر',
    assetLoading: 'در حال دریافت اطلاعات دارایی…',
    assetNotFound: 'هیچ دارایی‌ای با این شناسه در سرور ثبت نشده است.',
    assetError: 'دریافت اطلاعات دارایی از سرور ناموفق بود.',
    noTagId: 'از رکورد اول این تگ شناسه‌ای قابل استخراج نبود، بنابراین جستجوی دارایی انجام نشد.',
    assetCode: 'کد دارایی',
    assetName: 'نام دارایی',
    assetNameFa: 'نام فارسی',
    nfcTagId: 'شناسه تگ NFC',
    nfcSerial: 'سریال تراشه',
    assetClass: 'کلاس دارایی',
    active: 'وضعیت',
    activeYes: 'فعال',
    activeNo: 'غیرفعال',
    description: 'توضیحات',
    bindTitle: 'اتصال این تراشه به دارایی',
    bindScanned: 'سریال اسکن‌شده:',
    bindSave: 'ذخیره سریال روی این دارایی',
    bindReplace: 'جایگزینی سریال این دارایی',
    bindSaving: 'در حال ذخیره…',
    bindSaved: 'سریال تراشه روی این دارایی ذخیره شد.',
    bindAlready: 'این تراشه هم‌اکنون به همین دارایی متصل است.',
    bindReplaceWarning: 'این دارایی در حال حاضر سریال دیگری دارد و جایگزین می‌شود:',
    bindNoSerial: 'این تگ سریال سخت‌افزاری قابل خواندنی ندارد، بنابراین قابل اتصال نیست.',
    saveError: 'ذخیره سریال ناموفق بود.',
    saveForbidden: 'برای ثبت سریال روی دارایی دسترسی ندارید.'
  },
  restoreArchived: {
    action: 'بازگرداندن مقادیر',
    title: 'بازگرداندن مقادیر به فرم فعلی',
    intro: 'این مقادیر را قبلاً خودتان ثبت کرده بودید. هر موردی را — یک دارایی یا «پرسش‌های این کار» — که می‌خواهید به فرم فعلی برگردد انتخاب کنید.',
    mine: 'مقدار شما',
    current: 'مقدار فعلی',
    empty: 'خالی',
    yes: 'بله',
    no: 'خیر',
    conflictChip: 'مقدار فعلی جایگزین می‌شود',
    conflictWarning: 'برای {{count}} مورد، فرم فعلی هم‌اکنون مقدار دارد و ممکن است توسط کاربر دیگری ثبت شده باشد. این موارد پیش‌فرض انتخاب نشده‌اند.',
    mediaCount: '{{count}} فایل',
    missingMedia: '{{count}} فایل دیگر روی این دستگاه موجود نیست و بازنمی‌گردد.',
    missingWarning: '{{count}} فایل دیگر روی این دستگاه موجود نیست. بقیه فایل‌ها برمی‌گردند.',
    confirm: 'بازگرداندن {{count}} مورد',
    done: '{{count}} مورد به فرم فعلی بازگردانده شد. برای ثبت نهایی، فرم را باز کنید و تأیید کنید.',
    nothing: 'چیزی برای بازگرداندن وجود ندارد.',
    failed: 'بازگرداندن مقادیر انجام نشد.',
    refusalNoArchive: 'نسخه آرشیوی دیگر موجود نیست.',
    refusalNoLiveSheet: 'فرم فعلی روی این دستگاه موجود نیست. پس از همگام‌سازی دوباره تلاش کنید.',
    refusalNotYourWork: 'این فرم در حال حاضر به شما اختصاص ندارد.',
    refusalNotEditable: 'این فرم دیگر قابل ویرایش نیست.'
  },
} as const

export default fa
export type Translations = typeof fa
