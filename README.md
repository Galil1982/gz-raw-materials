# GZ Raw Materials

מעקב מחירי חומרי גלם ומטבעות מ-01.01.2019, מתעדכן אוטומטית פעמיים ביום דרך GitHub Actions.

## שלב 1 – איסוף נתונים (נוכחי)
- `fetch.py` – מושך את כל המדדים, בודק ושומר ב-`data/`.
- `data_report.md` – דוח תקינות אחרי כל הרצה: מה נמשך, מאיזה תאריך, פערים וקפיצות חריגות.
- `config.json` – רשימת המדדים.
- `tests/test_offline.py` – בדיקות לוגיקה ללא רשת.

## מדדים ומקורות
| מדד | סימול | מקור |
|---|---|---|
| נחושת LME 3 חודשים | MCU | Westmetall |
| פוליפרופילן DCE | DCCPc1 | AKShare / Sina (PP0) |
| נחושת COMEX | HG | Yahoo Finance (HG=F) |
| CNY/USD | CNY/USD | Yahoo (CNY=X, הפוך), בדיקה מול ECB |
| TWD/USD | TWD/USD | Yahoo (TWD=X, הפוך) |
| Brass | 2424 | Yahoo (2424.T) |
| JTGROUP | 601609 | Yahoo (601609.SS) |

## הרצה ידנית
Actions ← Update market data ← Run workflow.
