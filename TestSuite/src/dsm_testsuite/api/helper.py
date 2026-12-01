from fastapi import HTTPException, Request

from ..network_state import NetworkModelStore


def get_engine(request: Request):
    engine = getattr(request.app.state, "engine", None)
    if engine is None:
        raise HTTPException(503, "Database not configured")
    return engine

def get_run_manager(request: Request):
    run_manager = getattr(request.app.state, "run_manager", None)
    if run_manager is None:
        raise HTTPException(503, "Run manager not configured")
    return run_manager


def get_network_model_store(request: Request) -> NetworkModelStore:
    store = getattr(request.app.state, "network_model_store", None)
    if store is None:
        store = NetworkModelStore()
        request.app.state.network_model_store = store
    return store