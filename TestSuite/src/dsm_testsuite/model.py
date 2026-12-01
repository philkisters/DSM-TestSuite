"""Expected state of the Chord ring, derived from the actions a scenario has performed."""
from bisect import bisect_left
from hashlib import sha256

from dsm_protocol import hash_id

ID_BITS = 256
ID_SPACE = 1 << ID_BITS


class ChordModel:
    def __init__(self, replication_factor: int = 1) -> None:
        if replication_factor < 1:
            raise ValueError("replication_factor must be positive")
        self.replication_factor = replication_factor
        # Sorted by (hash, name), the same order as `Identity.ring_key`.
        self._ring: list[tuple[int, str]] = []
        self._images: set[str] = set()

    def store_image(self, image: str) -> None:
        self._images.add(image)

    def join(self, name: str) -> None:
        entry = (hash_id(name), name)
        if entry not in self._ring:
            self._ring.append(entry)
            self._ring.sort()

    def stop(self, name: str) -> None:
        """Remove a peer and images for which it held every replica."""
        if name in self:
            lost = {image for image in self._images if self._image_owners(image) == {name}}
            self._images.difference_update(lost)
        self.leave(name)

    def leave(self, name: str) -> None:
        self._ring = [e for e in self._ring if e[1] != name]

    def names(self) -> list[str]:
        return [n for _, n in self._ring]

    def __contains__(self, name: str) -> bool:
        return name in self.names()

    def successor_of_key(self, key: int) -> str:
        i = bisect_left(self._ring, (key % ID_SPACE, ""))
        return self._ring[i % len(self._ring)][1]

    def _index(self, name: str) -> int:
        for i, (_, n) in enumerate(self._ring):
            if n == name:
                return i
        raise KeyError(name)

    def successor(self, name: str) -> str:
        return self._ring[(self._index(name) + 1) % len(self._ring)][1]

    def predecessor(self, name: str) -> str:
        return self._ring[(self._index(name) - 1) % len(self._ring)][1]

    def fingers(self, name: str) -> list[str]:
        """Finger i is the first peer at or after (hash(name) + 2^i) mod 2^256."""
        base = hash_id(name)
        return [self.successor_of_key(base + (1 << i)) for i in range(ID_BITS)]

    def images(self, name: str) -> list[str]:
        """Return images assigned to the peer by any replica key."""
        self._index(name)
        return sorted(image for image in self._images if name in self._image_owners(image))

    def _image_owners(self, image: str) -> set[str]:
        key = hash_id(image)
        owners = set()
        for _ in range(self.replication_factor):
            index = bisect_left(self._ring, (key, image)) % len(self._ring)
            owners.add(self._ring[index][1])
            key = int.from_bytes(sha256(key.to_bytes(ID_BITS // 8, "big")).digest(), "big")
        return owners
