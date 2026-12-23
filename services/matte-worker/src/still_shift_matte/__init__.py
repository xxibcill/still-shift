"""Matte sequences for video clips, prepared offline and cached by content."""

from still_shift_depth.support import PreparationError

from .preparation import MattePreparationService

__all__ = ["MattePreparationService", "PreparationError"]
