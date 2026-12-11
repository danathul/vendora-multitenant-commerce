# قاعدة البيانات

التطبيق يشتغل الآن على **schema الـ kit تبع المساق** (`shopdb`)، وهي نفس الـ schema عند كل الفرق. البيانات أيضًا من الـ kit: مولّد بـ seed 42، يعني نفس البيانات عند الجميع. لذلك حذفنا `generate-data.js`.

| الحجم | الداتابيس | الطلبات | الأحداث | كل الصفوف |
| --- | --- | --- | --- | --- |
| lab (scale 0.2) | `shopdb` | 1.2 مليون | 8.8 مليون | ~14 مليون |
| full (scale 1) | `shopdb_full` | 6 مليون | 44 مليون | ~78 مليون |

## جداول الـ kit (لا نعدّلها)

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
| `app_checkout_requests` | مفتاح الـ checkout حتى لا يتكرر الطلب |
| `app_checkout_orders` | الطلبات التي أنشأها كل checkout (طلب لكل متجر) |

ما في foreign keys من جداول التطبيق إلى جداول الـ kit، لأن `load.sh` يحذف جداول الـ kit ويعيد إنشاءها، وأي FK عليها يمنع الحذف. **كل مرة تعيدين `load.sh`، أعيدي تشغيل `sql/app_tables.sql` ثم `npm run seed`.**

## ملفات T03

- `docs/T03-ADR-tenancy.md`: قرار الـ tenancy والـ PK.
- `docs/T03-design-review.md`: الـ checklist، والجداول التي تُعبّأ بالأرقام.
- `sql/t03_sizes.sql`: عدد الصفوف، وأحجام الجداول والـ indexes، وbytes لكل row، والـ skew.
- `sql/t03_cold_query.sql`: cold query لمتجر صغير ولمتجر 1، مع عدد الـ pages المقروءة من الديسك.
