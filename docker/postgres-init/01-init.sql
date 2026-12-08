-- Extensiones de la base de negocio
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Base separada para el world de eve (@workflow/world-postgres)
CREATE DATABASE workflow;
