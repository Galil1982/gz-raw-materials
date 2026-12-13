# שלב 1 | תוצאות בדיקת נתוני השוק

**הרצת 13.12.2026 הסתיימה בהצלחה.** 11 סדרות לצפייה ושני שערי מקור עברו בדיקה. התצפית האחרונה בכל הסדרות היא מ־11.12.2026. האיסוף התחיל ב־01.01.2019. השערים והמחירים שנבדקו הם תצפיות יומיות.

[דוח מפורט לכל מדד](https://github.com/Galil1982/gz-raw-materials/blob/e4d5f4c7f20f14327ef4de5e715faf5e9e17dd76/data_report.md) · [הרצת GitHub Actions](https://github.com/Galil1982/gz-raw-materials/actions/runs/49082414164) · [צילום הלוג](https://github.com/Galil1982/gz-raw-materials/blob/e4d5f4c7f20f14327ef4de5e715faf5e9e17dd76/proof/collector.png) · [הלוג המקורי בקובץ טקסט](https://github.com/Galil1982/gz-raw-materials/blob/e4d5f4c7f20f14327ef4de5e715faf5e9e17dd76/proof/collector.txt) · [כל הקבצים](https://github.com/Galil1982/gz-raw-materials/tree/e4d5f4c7f20f14327ef4de5e715faf5e9e17dd76/data)

## שערי מטבע

| מדד | תמורת דולר אמריקאי אחד | מחיר יחידה מקומית בדולרים | מקור ותאריך |
|---|---:|---:|---|
| יואן סיני | 6.678100 | 0.14974319 | Yahoo CNY=X, ‏11.12.2026 |
| דולר טאיוואני | 33.036598 | 0.03026946 | Yahoo TWD=X, ‏11.12.2026 |

שתי הסדרות ההיסטוריות כוללות 1,980 שערי FRED כל אחת עד 04.12.2026. התצפית הנוספת בכל סדרה היא ציטוט Yahoo מ־11.12.2026. ב־07–10.12 אין תצפיות בסדרות אלה. ההפרש בין שתי נקודות המטבע האחרונות משתרע על שבוע ומערב שני מקורות. אין להציגו כשינוי יומי. לא הופקו שערים מול השקל או האירו.

## מה נבדק בפועל

| בדיקה | תוצאה |
|---|---|
| בדיקות ללא רשת | 12 בדיקות עברו מקומית וב־GitHub, כולל נתון פגום, כפילות, כשל באיסוף ושימור נתונים |
| קריאה חוזרת מהמאגר | 25,513 תצפיות ב־13 זוגות CSV ו־JSON תואמות, כולל תאריך, ערך ומקור. נבדק גם latest.json |
| טבלאות Westmetall | כל 8,040 המחירים בארבע הסדרות התאימו לטבלאות השנתיות של 2019–2026. אין הפרשי ערך או תאריך |
| FRED | כל 3,960 התצפיות ההיסטוריות תאמו לדפי הנתונים הרשמיים ולייצוא ה־CSV של אותו מקור |
| שערים הופכיים | חישוב חוזר של 1 חלקי השער המקורי בכל 3,962 הרשומות עם Decimal |
| COMEX | 2,001 המרות לפי 2,204.62 ליברות לטון. ירידה של 22.253% מ־30 ל־31 ביולי 2025 נשמרה וסומנה בשתי היחידות. [דיווח על תנודת השוק](https://www.spglobal.com/market-intelligence/en/news-insights/research/prices-decline-as-us-50-tariff-excludes-refined-copper) |
| פליז | 2,010 חישובים לפי 60% נחושת Cash ו־40% אבץ Cash בתאריכים משותפים. ב־11.12 התקבלו 8,602.20 דולר לטון. הערכה, ללא פרמיה ועיבוד |
| פוליפרופילן | נצפתה קריאה מוצלחת ל־`ak.futures_main_sina` עם `PP0`, עמודות `日期` ו־`收盘价`. התווים בסינית קריאים בקובץ הטקסט, בצילום חלקם מוצגים כריבועים |
| השוואה לייצוא הקודם | COMEX, פוליפרופילן, Jintian ונחושת לשלושה חודשים תאמו בתאריכים ובמחירים בדיוק העיגול של הקבצים הקודמים. זו בדיקת המשכיות מול אותם ספקי מידע |
| שמירת הלוג | כל 47 שורות פלט האיסוף והבדיקה נמצאו באותו סדר בלוג ההרצה. הצילום נוצר ב־GitHub Actions מתוך פלט התהליכים |

שמות השדות בפועל הם `LME_Cu_cash` ו־`LME_Zn_cash`. בכל טבלה נבדקו עמודות Cash-Settlement ו־3-month. מניית 2424 אינה נכללת בנתוני הבדיקה. Jintian היא מניה משלימה בלבד. תאריך תחילת הנתונים שלה הוא 22.04.2020, [מועד הרישום למסחר](https://www.jtcopper.com/jtdt/1852).

## מקורות להשוואה

[נחושת 2019](https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Cu_cash&year=2019) · [אבץ 2019](https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Zn_cash&year=2019) · [נחושת 2026](https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Cu_cash&year=2026) · [אבץ 2026](https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Zn_cash&year=2026) · [DEXCHUS](https://fred.stlouisfed.org/data/DEXCHUS) · [DEXTAUS](https://fred.stlouisfed.org/data/DEXTAUS) · [פרסום H.10](https://www.federalreserve.gov/releases/h10/20261207/).

## גבולות הבדיקה

- [בשלב האבחון](https://github.com/Galil1982/gz-raw-materials/actions/runs/49082053905) בקשות FRED נכשלו עקב חריגה מזמן ההמתנה. כשל זה עצר את הפרסום. בהרצה החוזרת הופעלו בקשות במקביל בשיטת החיבור שעברה את בדיקת המקור. לא הוכחה זמינות קבועה.
- לא נבדקו כל לוחות החגים, מחירי כל יום מול ספק נתונים עצמאי נוסף, או תקינות המסכים וההתקנה במכשירים. בהיעדר מחיר לא הושלם ערך משוער.
- אין שינוי בקוד המסכים. [גרסת האתר שהייתה פעילה בעת הבדיקה](https://github.com/Galil1982/gz-raw-materials/blob/1114d490d1fb6fb0136005aba64f063186e82b03/app/app.js) כוללת הפניה ישנה למניה 2424, קוראת CSV ומציגה את ההפרש בין התצפיות האחרונות כשינוי יומי גם אם עבר שבוע. נדרשת התאמה לפני שילוב.
- בענף הבדיקה בוצעה הרצה בעקבות שינוי קוד. התזמון המוגדר פעמיים ביממה חל רק בענף הראשי. תזמון הגרסה החדשה לא נבדק. לא בוצע מעבר לשלב 2.

## קובצי השלב

[fetch.py](https://github.com/Galil1982/gz-raw-materials/blob/e4d5f4c7f20f14327ef4de5e715faf5e9e17dd76/fetch.py) · [config.json](https://github.com/Galil1982/gz-raw-materials/blob/e4d5f4c7f20f14327ef4de5e715faf5e9e17dd76/config.json) · [workflow](https://github.com/Galil1982/gz-raw-materials/blob/e4d5f4c7f20f14327ef4de5e715faf5e9e17dd76/.github/workflows/update-data.yml) · [בדיקות](https://github.com/Galil1982/gz-raw-materials/blob/e4d5f4c7f20f14327ef4de5e715faf5e9e17dd76/tests/test_offline.py) · [audit_data.py](https://github.com/Galil1982/gz-raw-materials/blob/e4d5f4c7f20f14327ef4de5e715faf5e9e17dd76/audit_data.py) · [README.md](https://github.com/Galil1982/gz-raw-materials/blob/e4d5f4c7f20f14327ef4de5e715faf5e9e17dd76/README.md) · [data_report.md](https://github.com/Galil1982/gz-raw-materials/blob/e4d5f4c7f20f14327ef4de5e715faf5e9e17dd76/data_report.md) · [data](https://github.com/Galil1982/gz-raw-materials/tree/e4d5f4c7f20f14327ef4de5e715faf5e9e17dd76/data) · [proof](https://github.com/Galil1982/gz-raw-materials/tree/e4d5f4c7f20f14327ef4de5e715faf5e9e17dd76/proof).

[הגיבוי לפני השינויים](https://github.com/Galil1982/gz-raw-materials/tree/backup-stage1-20261213) · [גרסת הנתונים שנבדקה](https://github.com/Galil1982/gz-raw-materials/tree/e4d5f4c7f20f14327ef4de5e715faf5e9e17dd76).
