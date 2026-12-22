"""HTTP routes for sign-in, settings, usage logs and evaluation."""
import os
from fastapi import APIRouter, File, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, Field
from . import evaluation, store

router = APIRouter(prefix="/api")
COOKIE = "lra_session"

class Credentials(BaseModel):
    username: str = Field(min_length=3, max_length=40)
    password: str = Field(min_length=8, max_length=128)

class Settings(BaseModel):
    model: str = Field(min_length=1, max_length=100)
    base_url: str = Field(min_length=8, max_length=200)
    min_similarity: float = Field(ge=0, le=1)

def _checked(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except (ValueError, UnicodeError, AttributeError, TypeError) as error:
        raise HTTPException(400, str(error))

def _admin(request):
    if request.state.user["role"] != "admin":
        raise HTTPException(403, "Only an administrator can do this.")

def _sign_in(response, body):
    token = store.login(body.username, body.password)
    if not token:
        raise HTTPException(401, "Wrong username or password (after 5 tries, wait a minute).")
    response.set_cookie(COOKIE, token, httponly=True, samesite="strict", max_age=store.SESSION_SECONDS)
    return store.session_user(token)

@router.get("/auth/status")
def status(request: Request):
    return {"setup_needed": store.user_count() == 0, "user": store.session_user(request.cookies.get(COOKIE))}

@router.post("/auth/setup")
def setup(body: Credentials, response: Response):
    _checked(store.set_user, body.username, body.password, "admin", first_only=True)
    return _sign_in(response, body)

@router.post("/auth/login")
def login(body: Credentials, response: Response):
    return _sign_in(response, body)

@router.post("/auth/logout")
def logout(request: Request, response: Response):
    store.logout(request.cookies.get(COOKIE))
    response.delete_cookie(COOKIE)
    return {"ok": True}

@router.get("/settings")
def get_settings():
    cfg = store.settings()
    return {"model": cfg["GROQ_MODEL"], "base_url": cfg["GROQ_BASE_URL"],
            "min_similarity": float(cfg["MIN_SIMILARITY"]), "key_set": bool(os.getenv("GROQ_API_KEY"))}

@router.put("/settings")
def put_settings(body: Settings, request: Request):
    _admin(request)
    _checked(store.save_settings, body.model, body.base_url, body.min_similarity)
    return {"ok": True}

@router.get("/logs")
def logs(request: Request):
    _admin(request)
    return store.usage()

@router.get("/eval/runs")
def runs():
    return evaluation.runs()

@router.post("/eval/run")
def run_builtin():
    items = evaluation.parse("questions.json", evaluation.BUILTIN.read_bytes())
    return {"id": _checked(evaluation.start, items, "Built-in 40 questions")}

@router.post("/eval/upload")
async def run_upload(file: UploadFile = File(...)):
    data = await file.read(1_000_001)
    if len(data) > 1_000_000:
        raise HTTPException(413, "Question file too large (1 MB maximum).")
    items = _checked(evaluation.parse, file.filename or "", data)
    return {"id": _checked(evaluation.start, items, (file.filename or "upload")[:80])}

@router.post("/eval/runs/{run_id}/retry")
def retry(run_id: int):
    return {"id": _checked(evaluation.start, run_id=run_id)}

@router.post("/eval/stop")
def stop():
    evaluation.stop()
    return {"ok": True}

@router.get("/eval/runs/{run_id}")
def report(run_id: int):
    found = evaluation.report(run_id)
    if not found:
        raise HTTPException(404, "Run not found")
    return found

@router.get("/eval/runs/{run_id}/csv")
def report_csv(run_id: int):
    return Response("\ufeff" + evaluation.to_csv(report(run_id)), media_type="text/csv",  # report() gives 404
                    headers={"Content-Disposition": f'attachment; filename="evaluation_run_{run_id}.csv"'})
