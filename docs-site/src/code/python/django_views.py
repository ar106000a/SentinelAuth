from django.http import JsonResponse
from sentinelauth import SentinelAuth
from sentinelauth.django import require_auth

sentinel = SentinelAuth()  # one for the whole server


@require_auth(sentinel)
def me(request):
    user = request.auth.user
    return JsonResponse({"id": user.id, "email": user.email})
