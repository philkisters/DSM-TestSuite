from .model import ChordModel


class NetworkModelStore:
    def __init__(self) -> None:
        self._models: dict[str, ChordModel] = {}

    def get(self, network_id: str) -> ChordModel | None:
        return self._models.get(network_id)

    def get_or_create(
        self,
        network_id: str,
        replication_factor: int | None,
    ) -> ChordModel:
        model = self._models.get(network_id)
        if model is None:
            model = ChordModel(replication_factor or 1)
            self._models[network_id] = model
        return model
