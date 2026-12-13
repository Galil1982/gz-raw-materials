# מחירי חומרי גלם ומטבעות | שלב 1

[דוח נתונים](data_report.md) · [קובצי נתונים](data/) · [הרצות GitHub Actions](https://github.com/Galil1982/gz-raw-materials/actions/workflows/update-data.yml)

שלב זה בודק את מקורות הנתונים, ההיסטוריה והחישובים. קובצי האתר הישנים אינם חלק מבדיקת השלב. יש להסתמך על הדוח ועל הקבצים בענף שנבדק. אין כאן עדכון מצטבר, מחשבון או בדיקת ממשק.

## מה נאסף

הטווח מתחיל ב־01.01.2019. לכל תצפית נשמרים תאריך, ערך ומקור. לכל סדרה קובץ CSV וקובץ JSON מלא, ולכולן קובץ סיכום משותף בשם `data/latest.json`. הדוח מונה 11 סדרות לשימוש ועוד שתי סדרות של שערי מקור המשמשות לבקרה.

| סדרה | מקור וחישוב | יחידה |
|---|---|---|
| נחושת, Cash ו־3 חודשים | [Westmetall](https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Cu_cash&year=2019) · LME_Cu_cash | דולר לטון |
| אבץ, Cash ו־3 חודשים | [Westmetall](https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Zn_cash&year=2019) · LME_Zn_cash | דולר לטון |
| נחושת COMEX | Yahoo Finance · HG=F · Close, והכפלה ב־2204.62 | דולר לליברה ודולר לטון |
| פוליפרופילן DCE | [AKShare / Sina](https://akshare.akfamily.xyz/data/futures/futures.html) · futures_main_sina · PP0 | יואן לטון |
| יואן | [FRED DEXCHUS](https://fred.stlouisfed.org/data/DEXCHUS) · Yahoo CNY=X | יואן לדולר, ובנפרד דולר ליואן |
| דולר טאיוואני | [FRED DEXTAUS](https://fred.stlouisfed.org/data/DEXTAUS) · Yahoo TWD=X | דולר טאיוואני לדולר אמריקאי, ובנפרד שער הפוך |
| מניית Ningbo Jintian | Yahoo Finance · 601609.SS · Close, החל מ[ההנפקה](https://www.jtcopper.com/jtdt/1852) ב־22.04.2020 | יואן למניה, מדד משלים בלבד |
| פליז מחושב | 60% נחושת Cash ו־40% אבץ Cash רק בתאריכים המשותפים | דולר לטון, הערכה, ללא פרמיה ועיבוד |

המקור ההיסטורי למטבעות הוא Board of Governors of the Federal Reserve System, H.10, via FRED. הקוד משווה את קובץ ה־CSV לטבלאות של אותן סדרות. שני הפורמטים משקפים אותו מקור. נשמר רק הציטוט האחרון של Yahoo מיום חול אם הוא מאוחר מהתצפית האחרונה של FRED. עד לפרסום ההיסטוריה עשויים להישאר פערים. ציטוט יומי עשוי להשתנות. אין מילוי של ימי חוסר.

## איך לבדוק

1. ב־GitHub נכנסים ל־Actions ופותחים את ההרצה של הענף שבודקים. בענף הבדיקה ההפעלה היא בדחיפת קוד. התזמון פעמיים ביום ב־05:17 וב־19:17 לפי UTC חל בענף הראשי בלבד.
2. בודקים את השלבים Run offline validation tests, Collect and validate full history, Check the actual exports independently ואת שמירת הנתונים. דוח הריצה זמין גם ב־Artifacts אם שלב האיסוף יצר אותו.
3. משווים בין הדוח לנתוני `data/`. דוח מפרט ימי שני עד שישי ללא נתון, כולל חגים, וקפיצות מעל 15% בין תצפיות עוקבות. תאריך ברשימה לבדו אינו הוכחה לתקלה. לוחות חגים מלאים של הבורסות לא נבדקו.
4. כשל של מקור חובה, סתירה בין תאריכי המטבע או כשל בבדיקות מונעים את פרסום הנתונים באותה הרצה. קובצי ההרצה המוצלחת האחרונה נשמרים במאגר.

## בדיקות מקומיות למפתחים

```sh
python -m pip install -r requirements.txt
python -m unittest discover -s tests -v
python fetch.py
python audit_data.py data
```

הבדיקות ללא רשת משתמשות בדוגמאות מלאכותיות בלבד. הבדיקה העצמאית קוראת מחדש את שני הפורמטים, משווה כל שורה, בודקת שש נקודות ייחוס מ־02.01.2019 ומחשבת את כל הנוסחאות מחדש באמצעות Decimal.
