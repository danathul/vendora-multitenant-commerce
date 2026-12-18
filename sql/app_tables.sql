DROP TABLE IF EXISTS app_categories;
DROP TABLE IF EXISTS app_product_images;
DROP TABLE IF EXISTS app_store_profiles;
DROP TABLE IF EXISTS app_user_addresses;
DROP TABLE IF EXISTS app_checkout_orders;
DROP TABLE IF EXISTS app_checkout_requests;
DROP TABLE IF EXISTS app_store_order_seq;
DROP TABLE IF EXISTS app_store_approvals;
DROP TABLE IF EXISTS app_users;

CREATE TABLE app_users (
  id             BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  email          VARCHAR(190)     NOT NULL,
  name           VARCHAR(120)     NOT NULL,
  password_hash  VARCHAR(100)     NOT NULL,
  role           ENUM('CUSTOMER','MERCHANT','ADMIN') NOT NULL DEFAULT 'CUSTOMER',
  tenant_id      INT UNSIGNED     NULL,
  phone          VARCHAR(30)      NULL,
  status         ENUM('ACTIVE','BLOCKED') NOT NULL DEFAULT 'ACTIVE',
  created_at     DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_app_users_email (email),
  KEY ix_app_users_tenant (tenant_id)
) ENGINE=InnoDB;

CREATE TABLE app_store_approvals (
  store_id    INT UNSIGNED  NOT NULL,
  status      ENUM('PENDING','APPROVED','SUSPENDED','REJECTED') NOT NULL DEFAULT 'PENDING',
  updated_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (store_id),
  KEY ix_app_store_approvals_status (status)
) ENGINE=InnoDB;

CREATE TABLE app_store_order_seq (
  store_id  INT UNSIGNED  NOT NULL,
  next_seq  INT UNSIGNED  NOT NULL,
  PRIMARY KEY (store_id)
) ENGINE=InnoDB;

CREATE TABLE app_checkout_requests (
  id           BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  app_user_id  BIGINT UNSIGNED  NOT NULL,
  request_key  VARCHAR(100)     NOT NULL,
  shipping_address VARCHAR(300) NULL,
  created_at   DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_app_checkout_user_key (app_user_id, request_key),
  CONSTRAINT fk_app_checkout_user FOREIGN KEY (app_user_id) REFERENCES app_users (id)
) ENGINE=InnoDB;

CREATE TABLE app_checkout_orders (
  order_id     BIGINT UNSIGNED  NOT NULL,
  checkout_id  BIGINT UNSIGNED  NOT NULL,
  tenant_id    INT UNSIGNED     NOT NULL,
  PRIMARY KEY (order_id),
  KEY ix_app_checkout_orders_checkout (checkout_id),
  CONSTRAINT fk_app_checkout_orders_req FOREIGN KEY (checkout_id) REFERENCES app_checkout_requests (id)
) ENGINE=InnoDB;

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

INSERT INTO app_store_order_seq (store_id, next_seq)
SELECT store_id, MAX(CAST(SUBSTRING(order_number, 6) AS UNSIGNED)) + 1
FROM orders
GROUP BY store_id;

SELECT 'app tables ready' AS status;
