from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


class ServiceError(Exception):
    def __init__(self, code: str, status: int, message: str):
        self.code, self.status, self.message = code, status, message


def payload(code: str, message: str) -> dict:
    return {"error": {"code": code, "message": message}}


async def service_error_handler(_: Request, exc: ServiceError) -> JSONResponse:
    return JSONResponse(payload(exc.code, exc.message), status_code=exc.status)


async def validation_error_handler(_: Request, __: RequestValidationError) -> JSONResponse:
    return JSONResponse(payload("invalid_input", "Request input is invalid."), status_code=422)


async def unexpected_error_handler(_: Request, __: Exception) -> JSONResponse:
    return JSONResponse(payload("provider_unavailable", "The service could not complete the request."), status_code=503)

