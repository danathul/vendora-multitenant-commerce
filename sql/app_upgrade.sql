-- Only for a database where the older sql/app_tables.sql was already run and whose app data
-- (logins, orders made in the app) must stay. Run once, as an administrator:
--   mysql -uroot -p shopdb < sql/app_upgrade.sql
-- A new database needs only sql/app_tables.sql.
ALTER TABLE app_users
  ADD COLUMN phone  VARCHAR(30) NULL AFTER tenant_id,
  ADD COLUMN status ENUM('ACTIVE','BLOCKED') NOT NULL DEFAULT 'ACTIVE' AFTER phone;
ALTER TABLE app_checkout_requests
  ADD COLUMN shipping_address VARCHAR(300) NULL AFTER request_key;

CREATE TABLE app_user_addresses (
  id           BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  app_user_id  BIGINT UNSIGNED  NOT NULL,
  address      VARCHAR(300)     NOT NULL,
  city         VARCHAR(80)      NULL,
  country_code CHAR(2)          NOT NULL,
  PRIMARY KEY (id),
  KEY ix_app_user_addresses_user (app_user_id),
  CONSTRAINT fk_app_user_addresses_user FOREIGN KEY (app_user_id) REFERENCES app_users (id)
) ENGINE=InnoDB;

CREATE TABLE app_store_profiles (
  store_id     INT UNSIGNED     NOT NULL,
  description  VARCHAR(500)     NULL,
  logo_url     VARCHAR(500)     NULL,
  PRIMARY KEY (store_id)
) ENGINE=InnoDB;

CREATE TABLE app_product_images (
  product_id   BIGINT UNSIGNED  NOT NULL,
  image_url    VARCHAR(500)     NOT NULL,
  PRIMARY KEY (product_id)
) ENGINE=InnoDB;

CREATE TABLE app_categories (
  name         VARCHAR(60)      NOT NULL,
  PRIMARY KEY (name)
) ENGINE=InnoDB;
