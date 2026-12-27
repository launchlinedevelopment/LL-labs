BEGIN;
CREATE SCHEMA IF NOT EXISTS labs;
CREATE TABLE labs.products (
 slug text PRIMARY KEY CHECK(slug ~ '^[a-z][a-z0-9-]{1,39}$'),
 name text NOT NULL, enabled boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE labs.policies (
 product text PRIMARY KEY REFERENCES labs.products,
 pro_cents int NOT NULL CHECK(pro_cents>=0), extra_cents int NOT NULL CHECK(extra_cents>=0),
 display_cents int NOT NULL CHECK(display_cents>=0),
 pro_micros int NOT NULL CHECK(pro_micros BETWEEN 0 AND 1500000),
 extra_micros int NOT NULL CHECK(extra_micros BETWEEN 0 AND 3000000),
 trial_micros int NOT NULL CHECK(trial_micros BETWEEN 0 AND 250000),
 pool_micros int NOT NULL CHECK(pool_micros BETWEEN 0 AND 10000000),
 trial_days int NOT NULL CHECK(trial_days BETWEEN 1 AND 7),
 trials_open boolean NOT NULL DEFAULT false, ai_enabled boolean NOT NULL DEFAULT true
);
CREATE TABLE labs.accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email text NOT NULL UNIQUE CHECK(email=lower(email)),
 password_hash text, email_verified_at timestamptz,
 role text NOT NULL DEFAULT 'customer' CHECK(role IN ('owner','admin','support','customer')),
 totp_cipher text, last_totp bigint NOT NULL DEFAULT -1, disabled boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE labs.tokens (
 digest text PRIMARY KEY, account uuid NOT NULL REFERENCES labs.accounts,
 purpose text NOT NULL CHECK(purpose IN ('invite','reset','session')),
 expires_at timestamptz NOT NULL, consumed_at timestamptz
);
CREATE TABLE labs.rate_limits (bucket text PRIMARY KEY, count int NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE labs.memberships (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product text NOT NULL REFERENCES labs.products,
 account uuid NOT NULL REFERENCES labs.accounts, plan text NOT NULL CHECK(plan IN ('pro','extra')),
 trial boolean NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 access_hash text NOT NULL UNIQUE, revoked boolean NOT NULL DEFAULT false,
 CHECK(ends_at>starts_at AND ends_at-starts_at<=CASE WHEN trial THEN interval '7 days' ELSE interval '31 days' END),
 UNIQUE(product,account)
);
CREATE TABLE labs.trial_claims (
 product text NOT NULL REFERENCES labs.products, email_hash text NOT NULL, claimed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(product,email_hash)
);
CREATE TABLE labs.usage_holds (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), membership uuid NOT NULL REFERENCES labs.memberships,
 period_start timestamptz NOT NULL, pool_month date NOT NULL, reserved int NOT NULL CHECK(reserved>0),
 actual int CHECK(actual>=0), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX usage_member_period ON labs.usage_holds(membership,period_start);
CREATE INDEX usage_pool_month ON labs.usage_holds(pool_month);
CREATE TABLE labs.displays (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), membership uuid NOT NULL REFERENCES labs.memberships,
 label text NOT NULL, mode text CHECK(mode IN ('desktop','projection','wall','tv')),
 pair_hash text UNIQUE, pair_expires timestamptz, device_hash text UNIQUE, paired_at timestamptz,
 revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE labs.tickets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product text NOT NULL REFERENCES labs.products,
 account uuid NOT NULL REFERENCES labs.accounts, subject text NOT NULL, body text NOT NULL,
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE labs.billing_test (
 id text PRIMARY KEY, membership uuid NOT NULL REFERENCES labs.memberships,
 status text NOT NULL, amount_cents int NOT NULL CHECK(amount_cents>=0), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE labs.stripe_events (id text PRIMARY KEY, received_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE labs.audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor uuid REFERENCES labs.accounts,
 action text NOT NULL, product text REFERENCES labs.products, target text, detail jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_created ON labs.audit(created_at DESC);
INSERT INTO labs.products(slug,name) VALUES ('axel','AXEL');
INSERT INTO labs.policies(product,pro_cents,extra_cents,display_cents,pro_micros,extra_micros,trial_micros,pool_micros,trial_days)
VALUES ('axel',1000,1500,500,1500000,3000000,250000,10000000,7);
COMMIT;
