from functools import wraps

from django.http import JsonResponse

from sentinel_auth import read_token


def sign_in_required(view):
    @wraps(view)
    def checked(request, *args, **kwargs):
        request.claims = read_token(request.headers.get("Authorization"))
        if request.claims is None:
            return JsonResponse({"error": "Sign in first"}, status=401)
        return view(request, *args, **kwargs)

    return checked


@sign_in_required
def me(request):
    return JsonResponse(
        {"id": request.claims["sub"], "email": request.claims["email"]}
    )
