"""A tiny NumPy MLP with readable activations and deterministic updates."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np


class TinyMLP:
    """Two-hidden-layer binary policy: 0 = wait, 1 = merge."""

    def __init__(self, input_dim: int = 4, hidden_dim: int = 16, seed: int = 0):
        self.input_dim = input_dim
        self.hidden_dim = hidden_dim
        rng = np.random.default_rng(seed)
        self.W1 = rng.normal(0, np.sqrt(2 / input_dim), (input_dim, hidden_dim))
        self.b1 = np.zeros(hidden_dim)
        self.W2 = rng.normal(0, np.sqrt(2 / hidden_dim), (hidden_dim, hidden_dim))
        self.b2 = np.zeros(hidden_dim)
        self.W3 = rng.normal(0, np.sqrt(2 / hidden_dim), (hidden_dim, 1))
        self.b3 = np.zeros(1)

    @staticmethod
    def _sigmoid(x: np.ndarray) -> np.ndarray:
        x = np.clip(x, -40, 40)
        return 1 / (1 + np.exp(-x))

    def _forward(self, X: np.ndarray) -> dict[str, np.ndarray]:
        X = np.asarray(X, dtype=np.float64)
        if X.ndim == 1:
            X = X.reshape(1, -1)
        z1 = X @ self.W1 + self.b1
        h1 = np.tanh(z1)
        z2 = h1 @ self.W2 + self.b2
        h2 = np.tanh(z2)
        logits = h2 @ self.W3 + self.b3
        return {"X": X, "z1": z1, "h1": h1, "z2": z2, "h2": h2, "logits": logits}

    def predict_proba(self, X: np.ndarray) -> np.ndarray:
        logits = self._forward(X)["logits"]
        return self._sigmoid(logits).reshape(-1)

    def fit(
        self,
        X: np.ndarray,
        y: np.ndarray,
        *,
        epochs: int,
        learning_rate: float,
        batch_size: int,
        seed: int,
    ) -> list[float]:
        """Train or continue training with Adam and binary cross-entropy."""
        X = np.asarray(X, dtype=np.float64)
        y = np.asarray(y, dtype=np.float64).reshape(-1, 1)
        if len(X) != len(y) or len(X) == 0:
            raise ValueError("X and y must have the same non-zero length")

        rng = np.random.default_rng(seed)
        params = [self.W1, self.b1, self.W2, self.b2, self.W3, self.b3]
        first = [np.zeros_like(p) for p in params]
        second = [np.zeros_like(p) for p in params]
        step = 0
        history: list[float] = []

        for _ in range(epochs):
            order = rng.permutation(len(X))
            for start in range(0, len(X), batch_size):
                idx = order[start : start + batch_size]
                xb, yb = X[idx], y[idx]
                cache = self._forward(xb)
                probs = self._sigmoid(cache["logits"])
                dlogits = (probs - yb) / len(xb)

                grads: list[np.ndarray] = [np.zeros_like(p) for p in params]
                grads[4] = cache["h2"].T @ dlogits
                grads[5] = dlogits.sum(axis=0)
                dh2 = dlogits @ self.W3.T
                dz2 = dh2 * (1 - cache["h2"] ** 2)
                grads[2] = cache["h1"].T @ dz2
                grads[3] = dz2.sum(axis=0)
                dh1 = dz2 @ self.W2.T
                dz1 = dh1 * (1 - cache["h1"] ** 2)
                grads[0] = cache["X"].T @ dz1
                grads[1] = dz1.sum(axis=0)

                step += 1
                for i, (param, grad) in enumerate(zip(params, grads)):
                    first[i] = 0.9 * first[i] + 0.1 * grad
                    second[i] = 0.999 * second[i] + 0.001 * grad**2
                    first_hat = first[i] / (1 - 0.9**step)
                    second_hat = second[i] / (1 - 0.999**step)
                    param -= learning_rate * first_hat / (np.sqrt(second_hat) + 1e-8)

            probs = np.clip(self.predict_proba(X), 1e-8, 1 - 1e-8).reshape(-1, 1)
            loss = -np.mean(y * np.log(probs) + (1 - y) * np.log(1 - probs))
            history.append(float(loss))
        return history

    def activation_record(self, x: np.ndarray) -> dict[str, Any]:
        cache = self._forward(x)
        return {
            "z1": cache["z1"][0].tolist(),
            "h1": cache["h1"][0].tolist(),
            "z2": cache["z2"][0].tolist(),
            "h2": cache["h2"][0].tolist(),
            "logit": float(cache["logits"][0, 0]),
            "merge_probability": float(self.predict_proba(x)[0]),
        }

    def save(self, path: str | Path) -> None:
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        np.savez(
            path,
            W1=self.W1,
            b1=self.b1,
            W2=self.W2,
            b2=self.b2,
            W3=self.W3,
            b3=self.b3,
            input_dim=self.input_dim,
            hidden_dim=self.hidden_dim,
        )

    @classmethod
    def load(cls, path: str | Path) -> "TinyMLP":
        data = np.load(path)
        model = cls(int(data["input_dim"]), int(data["hidden_dim"]))
        for name in ("W1", "b1", "W2", "b2", "W3", "b3"):
            setattr(model, name, data[name].copy())
        return model
