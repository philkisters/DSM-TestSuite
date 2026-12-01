import asyncio

from fastapi.testclient import TestClient

from dsm_testsuite.main import app
from dsm_testsuite.runs import RunManager
from dsm_testsuite.schemas import Run, RunStatus


def test_stop_run_without_active_run_is_404():
    app.state.run_manager = RunManager(None)
    r = TestClient(app).post("/api/runs/stop", json={"group_id": 1, "challenge_id": 1})
    assert r.status_code == 404


def test_stop_cancels_matching_active_run():
    async def scenario():
        manager = RunManager(None)
        run = Run(group_id=1, challenge_id=1, status=RunStatus.RUNNING)
        manager.runs[run.id] = run
        task = manager._run_tasks[run.id] = asyncio.create_task(asyncio.sleep(60))
        assert manager.stop(1, 2) is None
        assert manager.stop(1, 1) is run
        await asyncio.gather(task, return_exceptions=True)
        assert task.cancelled()
        assert run.id in manager._stop_requested

    asyncio.run(scenario())
