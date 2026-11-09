# Migraciones

- La cadena `0001…0038` aplicada en una Postgres vacía reproduce el esquema de producción (mismas 22 tablas y funciones; verificado el 2026-11-08).
- Producción las tiene registradas con otros nombres/consolidadas (`0035_advisor_hardening`, `0036_record_sale_validate_cart` solo existen allí). Para una base NUEVA usa esta cadena; en producción solo aplica migraciones con número mayor a 0038.
- Se eliminó el diseño alterno de presentaciones (`0019_kits_bulk_presentations`, `0020_backfill_default_presentations`: tablas `sales`, `sale_items`, `product_presentations`, `record_sale_v2`). Nunca se aplicó en producción y la app no lo usa.
- `0037` incluye `create_company(text,text,text,text)` como envoltorio de compatibilidad; bórralo cuando el frontend nuevo esté desplegado.
- Para probar en local: `tests/sql/run.sh`.
