# GZ Raw Materials

מעקב מחירי חומרי גלם ומטבעות מ-01.01.2019, מתעדכן אוטומטית פעמיים ביום דרך GitHub Actions.

## שלב 1 – איסוף נתונים (נוכחי)
- `fetch.py` – מושך את כל המדדים, בודק ושומר ב-`data/`.
- `data_report.md` – דוח תקינות אחרי כל הרצה: מה נמשך, מאיזה תאריך, פערים וקפיצות חריגות.
- `config.json` – רשימת המדדים, יחס הסגסוגת למדד הפליז (ברירת מחדל 60% נחושת / 40% אבץ).
- `tests/test_offline.py` – בדיקות לוגיקה ללא רשת.

## מקורות
| מדד | מקור |
|---|---|
| נחושת ואבץ LME (Cash, 3 חודשים) | Westmetall |
| נחושת COMEX, CNY, TWD, Ningbo Jintian | Yahoo Finance (yfinance) |
| בדיקת הצלבה למטבעות | FRED (DEXCHUS, DEXTAUS) |
| פוליפרופילן DCE | AKShare / Sina |

מדד הפליז הוא הערכה מחושבת (ללא פרמיה ועלות עיבוד), לא מחיר שוק.

## הרצה ידנית
Actions ← Update market data ← Run workflow.
