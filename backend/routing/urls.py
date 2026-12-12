
from django.urls import path
from . import views

urlpatterns = [
    path('', views.api_status, name='api-status'),
    path('routes/', views.calculate_routes, name='calculate-routes'),
]
