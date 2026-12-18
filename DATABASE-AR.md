# قاعدة البيانات

التطبيق يشتغل الآن على **schema الـ kit تبع المساق** (`shopdb`)، وهي نفس الـ schema عند كل الفرق. البيانات أيضًا من الـ kit: مولّد بـ seed 42، يعني نفس البيانات عند الجميع. لذلك حذفنا `generate-data.js`.

| الحجم | الداتابيس | الطلبات | الأحداث | كل الصفوف |
| --- | --- | --- | --- | --- |
| lab (scale 0.2) | `shopdb` | 1.2 مليون | 8.8 مليون | ~14 مليون |
| full (scale 1) | `shopdb_full` | 6 مليون | 44 مليون | ~78 مليون |

## جداول الـ kit (لا نغيّر أعمدتها)

`tenants`، `stores`، `products`، `customers`، `orders`، `order_items`، `payments`، `events`

- التاجر = `tenant`، ويقدر يملك أكثر من متجر.
- `tenant_id` موجود في كل جدول تابع للتاجر.
- الزبون مسجّل لكل متجر لوحده: `UNIQUE (store_id, email)`.
- **ممنوع** تشغيل `prisma db push` أو `prisma migrate` على `shopdb`، لأن Prisma ستحاول تغيير جداول الـ kit.

## جداول التطبيق (`app_*`)

ننشئها بملف `sql/app_tables.sql` بعد تحميل الـ kit، كـ root:

```bash
mysql -uroot -p shopdb < sql/app_tables.sql
```

| الجدول | ماذا فيه |
| --- | --- |
| `app_users` | الحسابات وكلمات السر؛ التاجر مربوط بـ `tenant_id` |
| `app_store_approvals` | موافقة الأدمن على المتاجر الجديدة (متاجر الـ kit مفعّلة) |
| `app_store_order_seq` | رقم الطلب التالي لكل متجر |
| `app_checkout_requests` | مفتاح الـ checkout حتى لا يتكرر الطلب، وعنوان التوصيل |
| `app_checkout_orders` | الطلبات التي أنشأها كل checkout (طلب لكل متجر) |
| `app_user_addresses` | عناوين الزبون المحفوظة |
| `app_store_profiles` | وصف المتجر وشعاره |
| `app_product_images` | رابط صورة المنتج |
| `app_categories` | التصنيفات التي لا يستعملها أي منتج بعد |

رسمة كل الجداول والعلاقات: `docs/ERD.md`.

ما في foreign keys من جداول التطبيق إلى جداول الـ kit، لأن `load.sh` يحذف جداول الـ kit ويعيد إنشاءها، وأي FK عليها يمنع الحذف. **كل مرة تعيدين `load.sh`، أعيدي تشغيل `sql/app_tables.sql` ثم `sql/t06_partition_events.sql` ثم `sql/t02_indexes.sql` ثم `npm run seed`.**

إذا عندك بيانات في جداول `app_*` القديمة وتريدين الاحتفاظ بها، شغّلي `sql/app_upgrade.sql` مرة واحدة بدل `sql/app_tables.sql`.

## ملفات T03

- `docs/T03-ADR-tenancy.md`: قرار الـ tenancy والـ PK.
- `docs/T03-design-review.md`: الـ checklist، والجداول التي تُعبّأ بالأرقام.
- `sql/t03_sizes.sql`: عدد الصفوف، وأحجام الجداول والـ indexes، وbytes لكل row، والـ skew.
- `sql/t03_cold_query.sql`: cold query لمتجر صغير ولمتجر 1، مع عدد الـ pages المقروءة من الديسك.

## ملفات T01 وT02 وT06 وT08 وT09

- `docs/T01-T02-tuning-report.md`: ترتيب الاستعلامات حسب الوقت، وكل index مع القياس قبل وبعد. الملف `sql/t02_indexes.sql`.
- `docs/T06-partitioning.md`: تقسيم `events` حسب الشهر. الملف `sql/t06_partition_events.sql`.
- `docs/T08-replication.md`: نسخة ثانية من السيرفر والـ failover (إضافي).
- `docs/T09-operations.md`: صفحة العمليات عند الأدمن. الملف `sql/t09_monitoring.sql`.
- `performance/`: شغل دانا على داتا الـ lab المشتركة، والتقرير `performance/evidence/Tuning.md`.
- `fullscale/`: نفس القياسات على الداتا الكاملة.

## ملفات T04 وT05 وT07

- `docs/T04-transactions.md`: كل transaction مع قواعدها ومستوى العزل، والـ anomalies، واختبار آخر 100 قطعة، واختبار الـ crash.
- `docs/T05-concurrency.md`: الـ deadlock وحلّه، وقياس 8 workers قبل وبعد، والـ hot rows.
- `docs/T05-runbook.md`: صفحة واحدة: ماذا نفعل إذا علّق الـ checkout.
- `docs/T07-recovery-plan.md`: الـ backup والاسترجاع، والـ RPO والـ RTO.
- `sql/t05_t07_server_settings.sql`: إعدادات السيرفر. **شغّلوه بعد `setup.sh` تبع الـ kit**، لأن `setup.sh` يضع `innodb_flush_log_at_trx_commit = 2`.
- `concurrency/` و`ops/`: الاختبارات والسكربتات. تعمل على سيرفر MySQL منفصل (بورت 3316) وليس على `shopdb` تبعكم.
- `docs/results/`: النتائج كما خرجت من السكربتات.
