-- Create non-superuser application role
CREATE ROLE app_user WITH LOGIN PASSWORD 'app_user_password';

-- Grant database access
GRANT CONNECT ON DATABASE sentinelauth TO app_user;
GRANT USAGE ON SCHEMA public TO app_user;

-- `pnpm --filter @sentinelauth/api db:setup` gives it the tables that have
-- row-level security, and no others.
