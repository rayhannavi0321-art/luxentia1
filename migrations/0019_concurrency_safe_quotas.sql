-- Database-side caps keep concurrent inserts from exceeding the application limits.
CREATE TRIGGER IF NOT EXISTS enforce_traveler_trip_limit
BEFORE INSERT ON traveler_trips
WHEN (SELECT COUNT(*) FROM traveler_trips WHERE user_id = NEW.user_id) >= 100
BEGIN
  SELECT RAISE(ABORT, 'traveler trip limit reached');
END;

CREATE TRIGGER IF NOT EXISTS enforce_traveler_trip_place_limit
BEFORE INSERT ON traveler_trip_places
WHEN (SELECT COUNT(*) FROM traveler_trip_places WHERE trip_id = NEW.trip_id) >= 60
BEGIN
  SELECT RAISE(ABORT, 'traveler trip place limit reached');
END;

CREATE TRIGGER IF NOT EXISTS enforce_traveler_saved_place_limit
BEFORE INSERT ON traveler_saved_places
WHEN (SELECT COUNT(*) FROM traveler_saved_places WHERE user_id = NEW.user_id) >= 200
BEGIN
  SELECT RAISE(ABORT, 'traveler saved place limit reached');
END;

-- Rate-limit rows remain subject to opportunistic pruning, not guaranteed expiry.
CREATE INDEX IF NOT EXISTS idx_host_login_limits_window_started_at
ON host_login_limits (window_started_at);
