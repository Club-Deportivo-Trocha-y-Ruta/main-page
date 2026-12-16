-- Tabla de votos del «Premio Trocha y Ruta de Oro 2026».
-- Ejecutar una sola vez en phpMyAdmin, con la base de datos ya seleccionada.
-- voter_hash = HMAC-SHA256(sub de Google, pepper). No se guarda correo, nombre ni IP.

CREATE TABLE premio_votes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  poll_id VARCHAR(32) NOT NULL,
  voter_hash CHAR(64) NOT NULL,
  candidate VARCHAR(48) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_poll_voter (poll_id, voter_hash),
  KEY idx_candidate (poll_id, candidate)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Resultados por candidato (solo para uso interno del club):
--   SELECT candidate, COUNT(*) AS votes
--   FROM premio_votes
--   WHERE poll_id = 'oro-2026'
--   GROUP BY candidate
--   ORDER BY votes DESC;
--
-- Total de votos:
--   SELECT COUNT(*) AS total FROM premio_votes WHERE poll_id = 'oro-2026';
--
-- Borrado tras la premiación (elimina los hashes de votantes; hacer antes un respaldo de los conteos):
--   DELETE FROM premio_votes WHERE poll_id = 'oro-2026';
--   -- o, si ya no se necesita nada de la tabla:
--   DROP TABLE premio_votes;
