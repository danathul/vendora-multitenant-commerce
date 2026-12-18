# Entity-relationship diagram

Two parts: the course kit's 8 tables and Vendora's 9 `app_*` tables. Solid lines are foreign keys in
MySQL. Dotted lines are references that the application checks: the kit's `load.sh` drops its tables, and a
foreign key from an `app_*` table would make that fail (see [T03-ADR-tenancy.md](T03-ADR-tenancy.md)).

## The kit's tables

```mermaid
erDiagram
  tenants ||--o{ stores : tenant_id
  stores ||--o{ products : store_id
  stores ||--o{ customers : store_id
  stores ||--o{ orders : store_id
  customers ||--o{ orders : customer_id
  orders ||--o{ order_items : order_id
  products ||--o{ order_items : product_id
  orders ||--o{ payments : order_id
  tenants {
    int id PK
    varchar name
    enum plan
    char country_code
    datetime created_at
  }
  stores {
    int id PK
    int tenant_id FK
    varchar name
    varchar slug UK
    char currency
    datetime created_at
  }
  products {
    bigint id PK
    int tenant_id
    int store_id FK
    varchar sku
    varchar title
    varchar category
    decimal price
    int stock_qty
    tinyint is_active
    datetime created_at
  }
  customers {
    bigint id PK
    int tenant_id
    int store_id FK
    varchar email
    varchar first_name
    varchar last_name
    varchar phone
    varchar city
    char country_code
    datetime created_at
  }
  orders {
    bigint id PK
    int tenant_id
    int store_id FK
    bigint customer_id FK
    varchar order_number
    enum status
    enum channel
    char currency
    decimal subtotal
    decimal shipping_fee
    decimal discount
    decimal total
    smallint item_count
    varchar shipping_city
    char shipping_country
    datetime created_at
    datetime updated_at
  }
  order_items {
    bigint id PK
    int tenant_id
    bigint order_id FK
    bigint product_id FK
    smallint quantity
    decimal unit_price
    decimal line_total
  }
  payments {
    bigint id PK
    int tenant_id
    bigint order_id FK
    enum provider
    enum status
    decimal amount
    char currency
    varchar provider_ref
    datetime created_at
  }
  events {
    bigint id PK
    int tenant_id
    int store_id
    bigint customer_id
    char session_id
    enum event_type
    bigint product_id
    bigint order_id
    enum device
    char country_code
    json properties
    datetime occurred_at
  }
```

Also unique: `products (store_id, sku)`, `customers (store_id, email)` and, added by
`sql/t02_indexes.sql`, `orders (order_number)`. `tenant_id` is on every table that belongs to a merchant.
`events` has no foreign keys (it is an append-only log), which is why it can be partitioned:
`sql/t06_partition_events.sql` changes its key to `(id, occurred_at)`.

## Vendora's tables

```mermaid
erDiagram
  app_users ||--o{ app_checkout_requests : app_user_id
  app_checkout_requests ||--o{ app_checkout_orders : checkout_id
  app_users ||--o{ app_user_addresses : app_user_id
  app_users {
    bigint id PK
    varchar email UK
    varchar name
    varchar password_hash
    enum role
    int tenant_id
    varchar phone
    enum status
    datetime created_at
  }
  app_store_approvals {
    int store_id PK, FK
    enum status
    datetime updated_at
  }
  app_store_order_seq {
    int store_id PK
    int next_seq
  }
  app_checkout_requests {
    bigint id PK
    bigint app_user_id FK
    varchar request_key
    varchar shipping_address
    datetime created_at
  }
  app_checkout_orders {
    bigint order_id PK, FK
    bigint checkout_id FK
    int tenant_id
  }
  app_user_addresses {
    bigint id PK
    bigint app_user_id FK
    varchar address
    varchar city
    char country_code
  }
  app_store_profiles {
    int store_id PK, FK
    varchar description
    varchar logo_url
  }
  app_product_images {
    bigint product_id PK, FK
    varchar image_url
  }
  app_categories {
    varchar name PK
  }
```

Also unique: `app_checkout_requests (app_user_id, request_key)`, the idempotency key of checkout.
`app_categories` holds categories that no product uses yet.

## Where the two parts meet

| `app_*` column | Kit table |
| --- | --- |
| `app_users.tenant_id` (merchants only) | `tenants` |
| `app_store_approvals.store_id`, `app_store_profiles.store_id`, `app_store_order_seq.store_id` | `stores` |
| `app_product_images.product_id` | `products` |
| `app_checkout_orders.order_id` | `orders` |

## Normal form

The tables are in third normal form, with deliberate exceptions, each for a reason:

| Repeated value | Why it is kept |
| --- | --- |
| `tenant_id` on orders, items, payments, events | Every query and every index starts with the tenant |
| `order_items.unit_price`, `orders.total`, `orders.item_count` | What the customer paid must not change when a price changes |
| `orders.currency`, `payments.currency` | The currency at the time of the sale |
| `orders.shipping_city`, `shipping_country` | The address of that delivery, not the customer's address today |
