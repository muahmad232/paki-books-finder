# Supabase database CA

`supabase-root-2021.crt` is Supabase's public database root CA certificate, not a credential or private key.

Downloaded over HTTPS from:
https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt

The database client uses it only for Supabase database/pooler endpoints, with certificate and hostname verification enabled. It expires 26 April 2031; update it if Supabase rotates its database CA. Override with `DATABASE_SSL_CA_FILE` for another trusted provider certificate.

Reference: https://supabase.com/docs/guides/platform/ssl-enforcement
