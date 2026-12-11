"""Deterministic comparison of held amount against disputed total."""

from __future__ import annotations

from app.schemas import ComplaintRef, HoldCheckResult, HoldFlag, Notice, format_inr


def hold_check(
    notice: Notice | None,
    complaints: list[ComplaintRef] | None = None,
) -> HoldCheckResult:
    """Compare the held/frozen amount against the disputed total in the notice."""
    active_complaints = complaints if complaints is not None else (notice.complaints if notice else [])
    if active_complaints:
        disputed_total = sum(c.disputed_amount for c in active_complaints)
    elif notice is not None:
        disputed_total = notice.disputed_amount
    else:
        disputed_total = 0

    held_amount = notice.held_amount if notice is not None else None

    if held_amount is None:
        return HoldCheckResult(
            flag=HoldFlag.HOLD_UNKNOWN,
            held_amount=None,
            disputed_total=disputed_total,
            difference=None,
            summary=(
                f"The held amount is not stated in the notice against a disputed amount of "
                f"{format_inr(disputed_total)}."
            ),
            questions_for_reviewer=[
                "A reviewer may wish to ask the bank what exact amount is currently marked on hold or frozen.",
                "Which order or communication specifies the amount to be held?",
            ],
        )

    difference = held_amount - disputed_total

    if held_amount > disputed_total:
        return HoldCheckResult(
            flag=HoldFlag.HOLD_EXCEEDS_DISPUTED,
            held_amount=held_amount,
            disputed_total=disputed_total,
            difference=difference,
            summary=(
                f"The hold of {format_inr(held_amount)} exceeds the disputed amount stated in the "
                f"notice ({format_inr(disputed_total)}) by {format_inr(difference)}."
            ),
            questions_for_reviewer=[
                "Which order authorises holding more than the disputed amount?",
                (
                    "A reviewer may wish to ask whether the hold can be reviewed and limited to "
                    f"the disputed amount ({format_inr(disputed_total)}) if the order allows."
                ),
            ],
        )

    if held_amount == disputed_total:
        return HoldCheckResult(
            flag=HoldFlag.HOLD_MATCHES_DISPUTED,
            held_amount=held_amount,
            disputed_total=disputed_total,
            difference=0,
            summary=(
                f"The hold of {format_inr(held_amount)} matches the disputed amount stated in the "
                f"notice ({format_inr(disputed_total)}). Nothing to challenge on hold size."
            ),
            questions_for_reviewer=[
                "A reviewer may wish to ask for the current status of the underlying complaint review.",
            ],
        )

    return HoldCheckResult(
        flag=HoldFlag.HOLD_LESS_THAN_DISPUTED,
        held_amount=held_amount,
        disputed_total=disputed_total,
        difference=difference,
        summary=(
            f"The hold of {format_inr(held_amount)} is less than the disputed amount stated in the "
            f"notice ({format_inr(disputed_total)}) by {format_inr(-difference)}."
        ),
        questions_for_reviewer=[
            "A reviewer may wish to ask whether only the available balance at the time of marking was held.",
        ],
    )
