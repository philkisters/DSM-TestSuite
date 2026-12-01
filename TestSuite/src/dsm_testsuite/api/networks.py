import httpx
from dsm_protocol import MessageCode
from fastapi import APIRouter, HTTPException, Request

from .helper import get_engine, get_network_model_store
from ..db import (
    NetworkExists,
    create_network,
    get_network,
    list_groups,
    list_networks,
)
from ..clients import ClientError, HTTPError, ProxyClient
from ..config import settings
from ..schemas import Network, NetworkCreate, NetworkImagePut, NetworkValidation
from ..steps.assertions import network_error_message, network_errors

router = APIRouter(tags=["networks"])


@router.get("/groups/{group_id}/networks", response_model=list[Network])
def get_networks(group_id: int, request: Request):
    return list_networks(get_engine(request), group_id)


@router.post("/groups/{group_id}/networks", response_model=Network, status_code=201)
def post_network(group_id: int, payload: NetworkCreate, request: Request):
    engine = get_engine(request)
    if not any(group.id == group_id for group in list_groups(engine)):
        raise HTTPException(404, f"Group {group_id} not found")
    try:
        return create_network(
            engine,
            group_id,
            payload.network_id,
            payload.orchestrator_version.value,
            payload.replication_factor,
        )
    except NetworkExists:
        raise HTTPException(
            409, f"Network '{payload.network_id}' already exists with different settings"
        )


def _get_network(request: Request, network_id: str):
    network = get_network(get_engine(request), network_id)
    if network is None:
        raise HTTPException(404, f"Network '{network_id}' not found")
    return network


@router.get("/networks/{network_id}", response_model=Network)
def get_network_definition(network_id: str, request: Request):
    return _get_network(request, network_id)


@router.post("/networks/{network_id}/images", status_code=202)
async def put_network_image(
    network_id: str,
    payload: NetworkImagePut,
    request: Request,
) -> dict[str, bool]:
    network = _get_network(request, network_id)
    try:
        async with httpx.AsyncClient(timeout=settings.http_timeout) as http:
            proxy = ProxyClient(settings.proxy_admin_url, network_id, http)
            response = await proxy.send_put_image_content(
                payload.peer_id,
                payload.image_id,
                payload.image,
            )
    except (ClientError, HTTPError) as exc:
        raise HTTPException(502, f"Failed to put image '{payload.image_id}': {exc}") from exc

    if response.code != MessageCode.ACK:
        raise HTTPException(
            502,
            f"Peer '{payload.peer_id}' did not acknowledge image '{payload.image_id}'",
        )

    model = get_network_model_store(request).get_or_create(
        network_id,
        network.replication_factor,
    )
    model.store_image(payload.image_id)
    return {"accepted": True}


@router.post("/networks/{network_id}/validate", response_model=NetworkValidation)
async def validate_network(
    network_id: str,
    request: Request,
) -> NetworkValidation:
    _get_network(request, network_id)
    model = get_network_model_store(request).get(network_id)
    if model is None or not model.names():
        raise HTTPException(
            409,
            "No peers have been tracked for this network; join peers through the TestSuite first",
        )

    async with httpx.AsyncClient(timeout=settings.http_timeout) as http:
        proxy = ProxyClient(settings.proxy_admin_url, network_id, http)
        errors = await network_errors(
            model,
            proxy,
            check_fingers=True,
            check_images=True,
        )
    return NetworkValidation(
        valid=not errors,
        errors=errors,
        message=network_error_message(errors) if errors else "network is valid",
    )
