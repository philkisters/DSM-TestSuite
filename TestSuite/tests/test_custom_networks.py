from datetime import datetime, timezone
from types import SimpleNamespace

import httpx
from fastapi.testclient import TestClient
from pydantic import ValidationError

from dsm_protocol import MessageCode

from dsm_testsuite.api import networks, orchestrator
from dsm_testsuite.main import app
from dsm_testsuite.model import ID_BITS
from dsm_testsuite.network_state import NetworkModelStore
from dsm_testsuite.schemas import NetworkCreate


def test_network_v1_rejects_replication_factor():
    try:
        NetworkCreate(
            network_id="network",
            orchestrator_version="v1",
            replication_factor=2,
        )
    except ValidationError:
        pass
    else:
        raise AssertionError("orchestrator v1 accepted a replication factor")


def test_store_custom_network(monkeypatch):
    group = SimpleNamespace(id=4)
    network = SimpleNamespace(
        id=1,
        group_id=4,
        network_id="custom",
        orchestrator_version="v2",
        replication_factor=3,
        created_at=datetime.now(timezone.utc),
    )
    monkeypatch.setattr(networks, "get_engine", lambda _request: "engine")
    monkeypatch.setattr(networks, "list_groups", lambda _engine: [group])
    monkeypatch.setattr(
        networks,
        "create_network",
        lambda engine, group_id, network_id, version, replication: network,
    )

    client = TestClient(app)
    response = client.post(
        "/api/groups/4/networks",
        json={
            "network_id": "custom",
            "orchestrator_version": "v2",
            "replication_factor": 3,
        },
    )

    assert response.status_code == 201
    assert response.json()["replication_factor"] == 3


def test_stored_replication_is_forwarded_for_every_new_peer(monkeypatch):
    requests = []

    class FakeClient:
        def __init__(self, **_kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def post(self, _url, *, json, headers):
            requests.append((json, headers))
            return httpx.Response(201, json=json)

        async def get(self, _url):
            return httpx.Response(200, json={"status": "ok"})

        async def aclose(self):
            return None

    monkeypatch.setattr(orchestrator, "get_engine", lambda _request: "engine")
    monkeypatch.setattr(
        orchestrator,
        "list_groups",
        lambda _engine: [SimpleNamespace(id=4, vm_ip="127.0.0.1")],
    )
    monkeypatch.setattr(
        orchestrator,
        "get_network",
        lambda _engine, _network_id: SimpleNamespace(
            group_id=4,
            network_id="custom",
            orchestrator_version="v2",
            replication_factor=3,
        ),
    )
    monkeypatch.setattr(orchestrator.httpx, "AsyncClient", FakeClient)

    client = TestClient(app)
    response = client.post(
        "/api/groups/4/orchestrator/start",
        json={"network_id": "custom", "peer_id": "peer-2"},
    )

    assert response.status_code == 201
    assert requests[0][0] == {
        "network_id": "custom",
        "peer_id": "peer-2",
        "replications": 3,
    }


def test_manual_image_upload_is_tracked_and_validation_reports_fingers_and_images(monkeypatch):
    network = SimpleNamespace(group_id=4, network_id="custom", replication_factor=3)
    store = NetworkModelStore()
    model = store.get_or_create("custom", network.replication_factor)
    model.join("peer-a")
    app.state.network_model_store = store
    monkeypatch.setattr(networks, "get_engine", lambda _request: "engine")
    monkeypatch.setattr(networks, "get_network", lambda _engine, _network_id: network)

    class FakeHttp:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, *_args, **_kwargs):
            return httpx.Response(200, json={"status": "ok"})

        async def aclose(self):
            return None

    class FakeProxy:
        def __init__(self, *_args):
            pass

        async def send_put_image_content(self, peer_id, image_id, image):
            assert (peer_id, image_id, image) == ("peer-a", "expected.png", "base64")
            return SimpleNamespace(code=MessageCode.ACK)

        async def send_get_neighborsmessage(self, peer):
            return SimpleNamespace(
                code=MessageCode.GET_NEIGHBORS_RESPONSE,
                content={
                    "successor": {"peer_id": peer},
                    "predecessor": {"peer_id": peer},
                },
            )

        async def send_get_finger_message(self, _peer):
            return SimpleNamespace(
                code=MessageCode.GET_FINGERS_RESPONSE,
                content={"fingers": [{"peer_id": "wrong-peer"}] * ID_BITS},
            )

        async def send_list_images_message(self, _peer):
            return SimpleNamespace(
                code=MessageCode.LIST_IMAGE_RESPONSE,
                content={"images": ["unexpected.png"]},
            )

    monkeypatch.setattr(networks.httpx, "AsyncClient", lambda **_kwargs: FakeHttp())
    monkeypatch.setattr(networks, "ProxyClient", FakeProxy)

    with TestClient(app) as client:
        uploaded = client.post(
            "/api/networks/custom/images",
            json={"peer_id": "peer-a", "image_id": "expected.png", "image": "base64"},
        )
        validation = client.post("/api/networks/custom/validate")

    assert uploaded.status_code == 202
    assert model.replication_factor == 3
    assert model.images("peer-a") == ["expected.png"]
    assert validation.status_code == 200
    result = validation.json()
    assert result["valid"] is False
    assert "finger table" in result["errors"][0]
    assert "image list" in result["errors"][0]
    assert result["message"].startswith("network is not valid (1 peer(s) wrong):")


def test_manual_orchestrator_join_and_leave_update_network_model(monkeypatch):
    network = SimpleNamespace(
        group_id=4,
        network_id="custom",
        orchestrator_version="v1",
        replication_factor=None,
    )
    store = NetworkModelStore()
    app.state.network_model_store = store
    monkeypatch.setattr(orchestrator, "get_engine", lambda _request: "engine")
    monkeypatch.setattr(
        orchestrator,
        "list_groups",
        lambda _engine: [
            SimpleNamespace(id=4, vm_ip="127.0.0.1"),
            SimpleNamespace(id=5, vm_ip="127.0.0.2"),
        ],
    )
    monkeypatch.setattr(orchestrator, "get_network", lambda _engine, _network_id: network)

    class FakeHttp:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def get(self, *_args, **_kwargs):
            return httpx.Response(200, json={"status": "ok"})

        async def post(self, *_args, **_kwargs):
            return httpx.Response(200, json={})

        async def aclose(self):
            return None

    monkeypatch.setattr(orchestrator.httpx, "AsyncClient", lambda **_kwargs: FakeHttp())

    with TestClient(app) as client:
        joined_a = client.post(
            "/api/groups/4/orchestrator/join",
            json={"network_id": "custom", "peer_id": "peer-a"},
        )
        joined_b = client.post(
            "/api/groups/5/orchestrator/join",
            json={"network_id": "custom", "peer_id": "peer-b"},
        )
        assert set(store.get("custom").names()) == {"peer-a", "peer-b"}
        left_a = client.post(
            "/api/groups/4/orchestrator/leave",
            json={"network_id": "custom", "peer_id": "peer-a"},
        )
        assert store.get("custom").names() == ["peer-b"]
        left_b = client.post(
            "/api/groups/5/orchestrator/leave",
            json={"network_id": "custom", "peer_id": "peer-b"},
        )

    assert all(
        response.status_code == 200
        for response in (joined_a, joined_b, left_a, left_b)
    )
    assert store.get("custom") is not None
    assert store.get("custom").names() == []
