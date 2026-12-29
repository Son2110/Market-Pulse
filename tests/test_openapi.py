"""Offline structural checks for docs/openapi.json (stdlib only)."""

import json
import unittest
from pathlib import Path


OPENAPI_PATH = Path(__file__).resolve().parent.parent / "docs" / "openapi.json"
REQUIRED_PATHS = {
    "/health/live",
    "/health/ready",
    "/health/read-ready",
    "/health/ready/fixture",
    "/health/ready/mongo",
    "/health/ready/ingestion",
    "/health/capabilities",
    "/metrics",
    "/api/auth/register",
    "/api/auth/login",
    "/api/auth/me",
    "/api/auth/logout",
    "/api/watchlists",
    "/api/watchlists/{id}",
    "/api/watchlists/{id}/symbols/{symbol}",
    "/api/assets/search",
    "/api/assets/{symbol}/history",
    "/api/observed/assets/search",
    "/api/observed/assets/latest",
    "/api/observed/assets/{symbol}/latest-window",
    "/api/observed/assets/{symbol}/history",
    "/api/observed/assets/{symbol}/collection-status",
    "/api/gold/quotes/latest",
    "/api/gold/quotes/history",
    "/api/news",
    "/api/realtime/ticket",
    "/api/realtime/ticks/{symbol}",
    "/api/alerts",
    "/api/alerts/events",
    "/api/alerts/{id}",
    "/internal/ingestion/deliveries",
    "/internal/ingestion/deliveries/{id}",
}


class OpenApiSpecTest(unittest.TestCase):
    def test_valid_openapi_3_1_document_covers_all_active_routes(self):
        spec = json.loads(OPENAPI_PATH.read_text(encoding="utf-8"))
        self.assertEqual(spec.get("openapi"), "3.1.0")
        self.assertIn("title", spec.get("info", {}))
        self.assertIn("version", spec.get("info", {}))

        paths = spec.get("paths", {})
        self.assertEqual(set(paths.keys()), REQUIRED_PATHS)

        schemes = spec.get("components", {}).get("securitySchemes", {})
        self.assertIn("bearerAuth", schemes)
        self.assertIn("ingestionSecret", schemes)

        for path, item in paths.items():
            self.assertTrue(path.startswith("/"), path)
            self.assertTrue(isinstance(item, dict) and item, path)
            for method, op in item.items():
                self.assertIn(method, {"get", "post", "put", "patch", "delete"})
                self.assertTrue(op.get("responses"), f"{method.upper()} {path} missing responses")


if __name__ == "__main__":
    unittest.main()
