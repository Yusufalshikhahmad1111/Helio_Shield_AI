import type {
  DecisionReport,
  Language,
  OperationalDomain,
  VerdictStatus,
} from './types';

export type ViewMode = 'simple' | 'technical';

export const VIEW_MODE_STORAGE_KEY = 'helioshield_view_mode';

export function formatConfidenceLabel(
  confidence: 'HIGH' | 'MEDIUM' | 'LOW',
  language: Language
): string {
  if (language === 'ar') {
    switch (confidence) {
      case 'HIGH':
        return 'ثقة عالية';
      case 'MEDIUM':
        return 'ثقة متوسطة';
      case 'LOW':
        return 'ثقة منخفضة';
    }
  }
  switch (confidence) {
    case 'HIGH':
      return 'High Confidence';
    case 'MEDIUM':
      return 'Medium Confidence';
    case 'LOW':
      return 'Low Confidence';
  }
}

/**
 * Removes any duplicated leading "Early warning (1–72h):" / "إنذار مبكر...:"
 * prefix from generated or fallback warning text so the banner displays the label once.
 */
export function stripDuplicateWarningPrefix(text: string): string {
  const cleaned = text.trim();
  return cleaned
    .replace(
      /^(?:إنذار\s+مبكر(?:\s+نشط)?\s*(?:\([^)]*\))?\s*[:：\-—]\s*)+/i,
      ''
    )
    .replace(
      /^(?:(?:active\s+)?early\s+warning(?:\s*\([^)]*\))?\s*[:：\-—]\s*)+/i,
      ''
    )
    .trim();
}

export interface SimpleOperatorSummary {
  questionTitle: string;
  meaning: string;
  actions: string[];
  quickFacts: Array<{
    label: string;
    value: string;
    tone: 'good' | 'warn' | 'bad';
  }>;
  earlyWarningPlain: string | null;
}

const DOMAIN_QUESTION: Record<OperationalDomain, { ar: string; en: string }> = {
  drone: {
    ar: 'ماذا يعني هذا لرحلتك بالدرون الآن؟',
    en: 'What does this mean for your drone flight?',
  },
  agriculture_rtk: {
    ar: 'ماذا يعني هذا لعمل الجرار والمزرعة الآن؟',
    en: 'What does this mean for your farm guidance?',
  },
  hf_radio: {
    ar: 'ماذا يعني هذا لجودة الاتصالات اللاسلكية الآن؟',
    en: 'What does this mean for your radio links?',
  },
  aurora: {
    ar: 'ماذا يعني هذا لفرصة رؤية الشفق الليلة؟',
    en: 'What does this mean for aurora viewing tonight?',
  },
};

function describeWeatherPlain(
  report: DecisionReport,
  language: Language
): string {
  const { localWeather } = report;
  const gust = localWeather.windGustsMs;
  const rain = localWeather.precipitationMm;
  const cloud = localWeather.cloudCoverPct;

  if (language === 'ar') {
    if (localWeather.source === 'unavailable') {
      return 'بيانات الطقس المحلي غير متاحة حالياً، لذا تحقّق من الرياح والسحب في موقعك قبل الانطلاق.';
    }
    const parts: string[] = [];
    if (gust >= 14) parts.push(`رياح قوية نسبياً (${gust.toFixed(0)} م/ث)`);
    else if (gust >= 9) parts.push(`رياح متوسطة (${gust.toFixed(0)} م/ث)`);
    else parts.push(`رياح هادئة (${gust.toFixed(0)} م/ث)`);

    if (rain >= 0.5) parts.push('أمطار نشطة');
    else if (cloud >= 75) parts.push('سماء غائمة');
    else if (cloud >= 35) parts.push('غيوم متفرقة');
    else parts.push('سماء صافية تقريباً');
    return `الطقس المحلي: ${parts.join('، ')}.`;
  }

  if (localWeather.source === 'unavailable') {
    return 'Local weather feed is currently unavailable — verify wind and sky conditions on-site before departure.';
  }
  const parts: string[] = [];
  if (gust >= 14) parts.push(`strong gusts (${gust.toFixed(0)} m/s)`);
  else if (gust >= 9) parts.push(`moderate gusts (${gust.toFixed(0)} m/s)`);
  else parts.push(`calm winds (${gust.toFixed(0)} m/s)`);

  if (rain >= 0.5) parts.push('active rain');
  else if (cloud >= 75) parts.push('mostly cloudy skies');
  else if (cloud >= 35) parts.push('partly cloudy skies');
  else parts.push('mostly clear skies');
  return `Local weather: ${parts.join(', ')}.`;
}

function getPlainStatusLabel(status: VerdictStatus, language: Language): string {
  if (language === 'ar') {
    if (status === 'GO') return 'مناسب للتشغيل';
    if (status === 'CAUTION') return 'ممكن مع حذر';
    if (status === 'DEGRADED') return 'تحتاج تحقق يدوي';
    return 'يُنصح بالتأجيل';
  }
  if (status === 'GO') return 'Safe to operate';
  if (status === 'CAUTION') return 'Proceed with caution';
  if (status === 'DEGRADED') return 'Manual check required';
  return 'Postpone operation';
}

/**
 * Generates plain, jargon-free operator guidance strictly grounded in the
 * locked deterministic verdict and real local/space conditions.
 * Never mentions L1, Bz, nT, Kp, MLat, IGRF-14, or CME.
 */
export function buildOperatorSummary(
  report: DecisionReport,
  language: Language
): SimpleOperatorSummary {
  const isAr = language === 'ar';
  const domain = report.primaryDomain;
  const { verdict, spaceWeather, localWeather } = report;
  const status = verdict.status;
  const sector = verdict.sectorOutput;
  const weatherLine = describeWeatherPlain(report, language);
  const maxAlt = sector?.maxSafeAltitudeM ?? (status === 'NO_GO' ? 0 : status === 'CAUTION' ? 60 : 120);
  const driftCm = sector?.estimatedDriftCm;
  const visualProb = sector?.visualProbabilityPct ?? spaceWeather.ovationProbLocal ?? 0;

  let meaning = '';
  let actions: string[] = [];

  if (status === 'DEGRADED') {
    meaning = isAr
      ? `لا تتوفر بيانات فضائية حية موثوقة في هذه اللحظة، لذلك أوقف النظام القرار التلقائي الآمن بدلاً من إعطاء موافقة غير مضمونة. ${weatherLine}`
      : `Live solar monitoring data is temporarily unavailable, so the system holds a safe caution state instead of guessing. ${weatherLine}`;
    actions = isAr
      ? [
          'تحقّق يدوياً من نشرات الطقس الفضائي والمحلي الرسمية قبل بدء المهمة.',
          'اجعل العمليات الحساسة في وضع الانتظار المؤقت أو على نطاق محدود وقريب منك.',
          'أعد فحص الحالة بعد دقائق عند عودة الاتصال بالبيانات الحية.',
        ]
      : [
          'Manually verify official local weather and space-weather advisories before starting.',
          'Keep sensitive operations on hold or restricted to short, nearby visual range.',
          'Re-run the check shortly once live data feeds recover.',
        ];
  } else if (domain === 'drone') {
    if (status === 'GO') {
      meaning = isAr
        ? `الظروف الفضائية هادئة ومناسبة لرحلات التصوير والمسح الجوي ضمن ارتفاع آمن حتى ${maxAlt} متر. ${weatherLine}`
        : `Space conditions are calm and suitable for survey flights up to a safe ceiling of ${maxAlt} m. ${weatherLine}`;
      actions = isAr
        ? [
            `التزم بالارتفاع الآمن المقترح (حتى ${maxAlt} م) وراقب البطارية واستقرار الإشارة.`,
            'نفّذ معايرة البوصلة الطبيعية قبل الإقلاع وتأكد من خط الرؤية المباشر.',
            'احتفظ بخطة هبوط احتياطية قريبة في حال تغيّرت سرعة الرياح.',
          ]
        : [
            `Stay within the recommended ceiling (up to ${maxAlt} m) and monitor battery and signal quality.`,
            'Perform a routine compass check before takeoff and keep visual line of sight.',
            'Keep a nearby alternate landing spot ready if winds pick up.',
          ];
    } else if (status === 'CAUTION') {
      meaning = isAr
        ? `يوجد اضطراب متوسط قد يقلّل دقة تحديد الموقع أو يزيد اهتزاز الطائرة. يمكن الطيران بحذر وعلى ارتفاع منخفض حتى ${maxAlt} متر. ${weatherLine}`
        : `Moderate disturbance may reduce positioning accuracy or increase drift. Fly cautiously and stay below ${maxAlt} m. ${weatherLine}`;
      actions = isAr
        ? [
            `خفّض سقف الطيران إلى ${maxAlt} م أو أقل وابقِ الطائرة ضمن مدى الرؤية المباشرة.`,
            'تجنّب الطيران الآلي البعيد فوق المباني أو خطوط الكهرباء وكن مستعداً للتحكم اليدوي.',
            'أعد فحص الحالة قبل الرحلة التالية إذا لاحظت انحرافاً في المسار أو ضعفاً في الإشارة.',
          ]
        : [
            `Keep flight altitude at ${maxAlt} m or lower and remain within direct visual range.`,
            'Avoid long autonomous missions near obstacles and stay ready for manual control.',
            'Re-check conditions before your next battery swap if you notice position drift.',
          ];
    } else {
      meaning = isAr
        ? `الظروف غير آمنة حالياً لطيران الدرون المساحي أو الآلي بسبب نشاط قوي قد يعطّل التوجيه أو يرفع مخاطر السقوط. ${weatherLine}`
        : `Conditions are currently unsafe for automated or survey drone flights due to strong disruption that can affect navigation. ${weatherLine}`;
      actions = isAr
        ? [
            'أجّل الرحلة المساحية أو الآلية حتى تهدأ الظروف وتعود الحالة إلى اللون الأخضر أو الأصفر.',
            'في حال وجود رحلة في الجو حالياً، أعِد الطائرة فوراً بالتحكم اليدوي إلى نقطة الإقلاع.',
            'استخدم نوافذ الوقت الآمنة القادمة لجدولة الرحلة بدلاً من الإقلاع الآن.',
          ]
        : [
            'Postpone survey or automated flights until conditions return to calm levels.',
            'If an aircraft is airborne, switch to manual steering and return to home immediately.',
            'Reschedule for the next calm forecast window instead of launching now.',
          ];
    }
  } else if (domain === 'agriculture_rtk') {
    const driftTextAr =
      typeof driftCm === 'number'
        ? `انحراف تقريبي حول ${Math.round(driftCm)} سم`
        : 'احتمال تذبذب في دقة الخطوط';
    const driftTextEn =
      typeof driftCm === 'number'
        ? `estimated drift around ${Math.round(driftCm)} cm`
        : 'possible lane-guidance jitter';

    if (status === 'GO') {
      meaning = isAr
        ? `إشارة التوجيه الدقيق للجرارات والمعدات الزراعية مستقرة الآن (${driftTextAr}). ${weatherLine}`
        : `Precision guidance for tractors and farm equipment is stable right now (${driftTextEn}). ${weatherLine}`;
      actions = isAr
        ? [
            'تابع البذر أو الرش الدقيق كالمعتاد مع مراقبة شاشة الدقة الروتينية.',
            'احفظ إحداثيات حدود الحقل محلياً كنسخة احتياطية.',
            'تفقّد التحديثات قبل بدء وردية المساء أو اليوم التالي.',
          ]
        : [
            'Proceed with planting, spraying, or mapping as scheduled with normal receiver checks.',
            'Keep local field boundary backups saved on the cabin display.',
            'Check the forecast again before starting the next shift.',
          ];
    } else if (status === 'CAUTION') {
      meaning = isAr
        ? `قد تتراجع دقة التوجيه الآلي قليلاً اليوم (${driftTextAr}). مناسبة للأعمال العامة مع مراجعة بصرية مستمرة. ${weatherLine}`
        : `Guidance precision may temporarily soften today (${driftTextEn}). Suitable for general tasks with close visual monitoring. ${weatherLine}`;
      actions = isAr
        ? [
            'راقب خطوط الجرار بصرياً ولا تعتمد بالكامل على القيادة الذاتية في الصفوف الضيقة.',
            'أجّل البذر الدقيق جداً أو حفر المصارف الحساسة إلى نافذة أهدأ إن أمكن.',
            'تجنّب دمج خرائط المسح اليوم قبل التأكد من استقرار الدقة.',
          ]
        : [
            'Monitor implement lines visually instead of relying blindly on auto-steer.',
            'Delay ultra-precision seeding or drainage grading to a calmer window if possible.',
            'Verify receiver lock before overwriting field mapping boundaries.',
          ];
    } else {
      meaning = isAr
        ? `نشاط قوي يربك إشارات التوجيه الدقيق ويجعل الانحراف كبيراً (${driftTextAr}). لا يُنصح بالزراعة الدقيقة الآن. ${weatherLine}`
        : `Strong disruption is degrading precision farm guidance (${driftTextEn}). High-accuracy fieldwork is not recommended right now. ${weatherLine}`;
      actions = isAr
        ? [
            'أوقف العمل بالقيادة الذاتية الدقيقة في المهام الحساسة مثل البذر أو الرش القريب من الحدود.',
            'حوّل العمل إلى مهام غير معتمدة على الدقة السنتيمترية أو انتظر تحسّن الحالة.',
            'أعد معايرة الإشارة وتحقق من استقرار القراءة بعد هدوء النشاط.',
          ]
        : [
            'Pause precision auto-steer for tight seeding, banding, or boundary spraying.',
            'Switch to non-precision tasks or hold until conditions stabilize.',
            'Re-verify guidance lock and re-check accuracy once conditions clear.',
          ];
    }
  } else if (domain === 'hf_radio') {
    if (status === 'GO') {
      meaning = isAr
        ? `جودة الاتصالات اللاسلكية بعيدة المدى مستقرة وواضحة حالياً دون انقطاعات متوقعة. ${weatherLine}`
        : `Long-range wireless radio links are clear and stable with no major blackout expected. ${weatherLine}`;
      actions = isAr
        ? [
            'استخدم الترددات الأساسية المعتمدة لخطط الاتصال الحالية.',
            'نفّذ اختبار جودة صوت روتيني مع المحطات البعيدة.',
            'احتفظ بقناة احتياطية محددة مسبقاً كإجراء قياسي.',
          ]
        : [
            'Continue using primary assigned radio channels for scheduled traffic.',
            'Run routine voice checks with distant stations as needed.',
            'Keep a secondary backup channel ready as standard practice.',
          ];
    } else if (status === 'CAUTION') {
      meaning = isAr
        ? `يُتوقّع تشويش متقطع أو ضعف في بعض الموجات اللاسلكية البعيدة، خصوصاً خلال ساعات النهار. ${weatherLine}`
        : `Intermittent noise or fading may affect long-range radio links, especially on sunlit paths. ${weatherLine}`;
      actions = isAr
        ? [
            'انتقل إلى قناة احتياطية أو تردد مختلف إذا لاحظت انخفاض وضوح الصوت.',
            'جهّز وسيلة تواصل بديلة (إنترنت أو هاتف فضائي) للرسائل العاجلة.',
            'أرسل التقارير التشغيلية المهمة باختصار وكرّر تأكيد الاستلام.',
          ]
        : [
            'Switch to an alternate channel if voice clarity drops or fades out.',
            'Keep a backup link (internet or satellite phone) ready for urgent traffic.',
            'Keep critical messages concise and confirm receipt explicitly.',
          ];
    } else {
      meaning = isAr
        ? `خطر مرتفع لانقطاع أو ضعف شديد في الاتصالات اللاسلكية بعيدة المدى حالياً. ${weatherLine}`
        : `High risk of severe fading or temporary blackout on long-range radio channels right now. ${weatherLine}`;
      actions = isAr
        ? [
            'اعتمد فوراً على وسائل التواصل البديلة (الأقمار الصناعية أو الشبكات الأرضية).',
            'لا تعتمد على قناة لاسلكية واحدة لعمليات السلامة أو الإرسال الحرج.',
            'تحقّق مجدداً من صفاء القنوات بعد تراجع النشاط الشمسي.',
          ]
        : [
            'Switch critical communications to satellite or terrestrial backup links immediately.',
            'Do not rely on a single radio path for safety-critical coordination.',
            'Recheck channel availability once disturbance subsides.',
          ];
    }
  } else {
    // aurora
    const dir = isAr
      ? sector?.bestDirectionAr ?? 'نحو الأفق الشمالي'
      : sector?.bestDirectionEn ?? 'toward the northern horizon';
    if (status === 'GO') {
      meaning = isAr
        ? `فرصة جيدة لرؤية وتصوير الشفق القطبي في منطقتك (تقدير الرؤية نحو ${Math.round(visualProb)}%). ابحث عن مكان مظلم وانظر ${dir}. ${weatherLine}`
        : `Good chance to spot and photograph the aurora from your area (visibility around ${Math.round(visualProb)}%). Find dark skies and look ${dir}. ${weatherLine}`;
      actions = isAr
        ? [
            'ابتعد عن أضواء المدينة واترك عينيك تعتادان الظلام لمدة 15 دقيقة.',
            `وجّه الكاميرا ${dir} واستخدم حاملاً ثلاثياً مع تعريض قصير (4–10 ثوانٍ).`,
            'راقب صفاء السماء، فالسحب الكثيفة قد تحجب الرؤية رغم نشاط الشفق.',
          ]
        : [
            'Move away from city lights and let your eyes adapt to the dark for 15 minutes.',
            `Aim ${dir} using a tripod and a 4–10 second exposure.`,
            'Watch cloud gaps closely — thick cloud cover can block an otherwise bright display.',
          ];
    } else if (status === 'CAUTION') {
      meaning = isAr
        ? `فرصة محدودة أو ضعيفة لرؤية الشفق بالعين المجردة الآن (تقدير ${Math.round(visualProb)}%)؛ قد يظهر فقط في الكاميرا أو في حال صفاء الأفق. ${weatherLine}`
        : `Limited chance of seeing the aurora with the naked eye right now (around ${Math.round(visualProb)}%); a camera may pick up faint glow if skies clear. ${weatherLine}`;
      actions = isAr
        ? [
            `اختر موقعاً مفتوحاً بعيداً عن الأضواء مع رؤية واضحة ${dir}.`,
            'اعتمد على الكاميرا بتعريض طويل نسبياً لأن الألوان الخافتة قد لا تُرى بالعين.',
            'راجع توقعات الليلة والليالي القادمة لاختيار وقت أكثر صفاءً ونشاطاً.',
          ]
        : [
            `Pick an open dark spot with an unobstructed view ${dir}.`,
            'Use a camera with longer exposures, since faint glow often shows on sensors before eyes.',
            'Check the next night windows for clearer skies or stronger activity.',
          ];
    } else {
      meaning = isAr
        ? `غير مناسب حالياً لرصد الشفق بسبب ضوء النهار أو الغيوم الكثيفة أو ضعف النشاط في موقعك. ${weatherLine}`
        : `Not suitable for aurora viewing right now due to daylight, heavy clouds, or weak activity at your location. ${weatherLine}`;
      actions = isAr
        ? [
            'انتظر حلول الظلام التام أو انقشاع السحب قبل الخروج للمراقبة.',
            'اطّلع على أفضل نوافذ الرؤية القادمة خلال 72 ساعة لتخطيط رحلة التصوير.',
            'استعد بموقع مظلم مسبقاً إذا ارتفع النشاط في ساعات الفجر.',
          ]
        : [
            'Wait for full darkness or clearing skies before heading out.',
            'Check the upcoming 72-hour windows to plan your viewing trip.',
            'Keep a dark-sky spot picked out in case activity strengthens later tonight.',
          ];
    }
  }

  const quickFacts: SimpleOperatorSummary['quickFacts'] = [
    {
      label: isAr ? 'الخلاصة التشغيلية' : 'Operational Status',
      value: getPlainStatusLabel(status, language),
      tone: status === 'GO' ? 'good' : status === 'NO_GO' ? 'bad' : 'warn',
    },
  ];

  if (domain === 'drone') {
    quickFacts.push({
      label: isAr ? 'أقصى ارتفاع آمن' : 'Max Safe Altitude',
      value: maxAlt > 0 ? `${maxAlt} ${isAr ? 'م' : 'm'}` : isAr ? 'ممنوع الإقلاع' : 'Grounded',
      tone: maxAlt >= 100 ? 'good' : maxAlt >= 40 ? 'warn' : 'bad',
    });
  } else if (domain === 'agriculture_rtk') {
    quickFacts.push({
      label: isAr ? 'ثبات التوجيه' : 'Guidance Stability',
      value:
        sector?.fixStability === 'RTK-FIX'
          ? isAr ? 'ثابت ودقيق' : 'Stable & Accurate'
          : sector?.fixStability === 'FLOAT-RISK'
          ? isAr ? 'متذبذب أحياناً' : 'Occasional Drift'
          : isAr ? 'غير مستقر' : 'Unstable',
      tone:
        sector?.fixStability === 'RTK-FIX'
          ? 'good'
          : sector?.fixStability === 'FLOAT-RISK'
          ? 'warn'
          : 'bad',
    });
  } else if (domain === 'aurora') {
    quickFacts.push({
      label: isAr ? 'تقدير وضوح الرؤية' : 'Viewing Chance',
      value: `${Math.round(visualProb)}%`,
      tone: visualProb >= 55 ? 'good' : visualProb >= 25 ? 'warn' : 'bad',
    });
  } else {
    quickFacts.push({
      label: isAr ? 'جودة القناة' : 'Link Quality',
      value:
        status === 'GO'
          ? isAr ? 'واضحة' : 'Clear'
          : status === 'CAUTION'
          ? isAr ? 'تشويش متوسط' : 'Moderate Noise'
          : status === 'DEGRADED'
          ? isAr ? 'غير مؤكدة' : 'Unverified'
          : isAr ? 'معرّضة للانقطاع' : 'Blackout Risk',
      tone: status === 'GO' ? 'good' : status === 'NO_GO' ? 'bad' : 'warn',
    });
  }

  quickFacts.push({
    label: isAr ? 'الطقس المحلي الآن' : 'Local Conditions',
    value:
      localWeather.source === 'unavailable'
        ? isAr ? 'غير متوفر' : 'Unavailable'
        : isAr
        ? `رياح ${localWeather.windGustsMs.toFixed(0)} م/ث · سحب ${localWeather.cloudCoverPct}%`
        : `Wind ${localWeather.windGustsMs.toFixed(0)} m/s · Clouds ${localWeather.cloudCoverPct}%`,
    tone:
      localWeather.source === 'unavailable' || localWeather.windGustsMs >= 14 || localWeather.precipitationMm >= 0.5
        ? 'warn'
        : 'good',
  });

  const hasEarlyWarning = Boolean(
    spaceWeather.southwardBzAlert ||
      spaceWeather.recentCmes.some((c) => c.isEarthDirected)
  );
  const earlyWarningPlain = hasEarlyWarning
    ? isAr
      ? 'هناك مؤشرات على احتمال تغيّر النشاط الشمسي خلال الساعات أو الأيام الثلاثة القادمة — راقب التحديثات قبل المهام الطويلة.'
      : 'Incoming solar activity may increase over the coming hours to 3 days — re-check before long missions.'
    : null;

  return {
    questionTitle: DOMAIN_QUESTION[domain][language],
    meaning,
    actions: actions.slice(0, 3),
    quickFacts,
    earlyWarningPlain,
  };
}
