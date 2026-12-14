"""The free plan's routes. Include them in your project's URL configuration."""

from django.urls import path

from . import views, webhooks

app_name = "free_plan"

urlpatterns = [
    path("free-plan/", views.start_free_plan_page, name="start_free_plan"),
    path("api/free-plan/evaluate-first/", views.start_free_plan_evaluate_first, name="evaluate_first"),
    path("api/free-plan/grant-first/", views.start_free_plan_grant_first, name="grant_first"),
    # The webhook endpoint's URL. The setup command adds it with this exact address,
    # because a redirect counts as a failed delivery.
    path("webhooks/abusezero/", webhooks.receive_abusezero_webhook, name="abusezero_webhook"),
]
