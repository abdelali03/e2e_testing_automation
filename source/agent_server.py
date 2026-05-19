import os
from typing import Optional

from fastapi import FastAPI
from pydantic import BaseModel
from dotenv import load_dotenv

from browser_use import Agent, Browser

# Wichtig:
# Erst browser_use.ChatOpenAI probieren, weil es am besten zu browser-use passt.
try:
    from browser_use import ChatOpenAI
except Exception:
    from langchain_openai import ChatOpenAI

load_dotenv()

app = FastAPI(title="Browser-Use Agent Service")

LLM_PROVIDER = os.getenv("LLM_PROVIDER", "openrouter").lower()
BROWSER_USE_MODEL = os.getenv("BROWSER_USE_MODEL", "google/gemini-2.5-flash")

if LLM_PROVIDER == "groq":
    API_KEY = os.getenv("GROQ_API_KEY")
    BASE_URL = "https://api.groq.com/openai/v1"
else:
    API_KEY = os.getenv("OPENROUTER_API_KEY")
    BASE_URL = "https://openrouter.ai/api/v1"

if not API_KEY:
    raise RuntimeError("Missing API key for browser-use model provider")


def create_llm():
    """
    Verschiedene ChatOpenAI-Versionen haben verschiedene Parameter.
    Deshalb versuchen wir mehrere Varianten.
    """
    common = {
        "base_url": BASE_URL,
        "api_key": API_KEY,
        "model": BROWSER_USE_MODEL,
        "temperature": 0.1,
    }

    # Variante 1: Viele OpenAI/LangChain Wrapper akzeptieren max_tokens direkt.
    try:
        return ChatOpenAI(
            **common,
            max_tokens=int(os.getenv("BROWSER_USE_MAX_TOKENS", "1500")),
        )
    except TypeError:
        pass

    # Variante 2: Manche akzeptieren max_completion_tokens.
    try:
        return ChatOpenAI(
            **common,
            max_completion_tokens=int(os.getenv("BROWSER_USE_MAX_TOKENS", "1500")),
        )
    except TypeError:
        pass

    # Variante 3: Fallback ohne Token-Limit.
    return ChatOpenAI(**common)


llm = create_llm()

# browser-use erwartet manchmal provider/model Attribute
try:
    llm.__dict__["provider"] = "openai"
    llm.__dict__["model"] = BROWSER_USE_MODEL
except Exception:
    pass


class BrowserUseRequest(BaseModel):
    url: str
    task: str
    headless: bool = False
    max_steps: Optional[int] = 15


class BrowserUseResponse(BaseModel):
    success: bool
    final_state: str
    error: Optional[str] = None


async def safe_close_browser(browser):
    for method_name in ["close", "kill", "stop", "shutdown"]:
        method = getattr(browser, method_name, None)
        if callable(method):
            try:
                result = method()
                if hasattr(result, "__await__"):
                    await result
                return
            except Exception:
                pass


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "provider": LLM_PROVIDER,
        "model": BROWSER_USE_MODEL,
    }


@app.post("/run-task", response_model=BrowserUseResponse)
async def run_task(request: BrowserUseRequest):
    print("🤖 [browser-use] Neuer Task")
    print("🌐 URL:", request.url)
    print("📋 Task:", request.task)

    browser = Browser(headless=request.headless)

    full_task = f"""
Go to:
{request.url}

Task:
{request.task}

Rules:
- Complete the task end-to-end.
- If login is needed, use only credentials included in the task.
- For time pickers, click the field/spinbutton first, clear it, then type manually.
- For editable table cells, click the cell first, then type.
- After saving, verify success message or created content.
- Stop as soon as the task is clearly completed.
"""

    try:
        agent = Agent(
            task=full_task,
            llm=llm,
            browser=browser,
        )

        try:
            history = await agent.run(max_steps=request.max_steps)
        except TypeError:
            history = await agent.run()

        success = False
        final_state = "Task finished"

        try:
            success = bool(history.is_done())
        except Exception:
            # Falls browser-use Version keine is_done Methode sauber liefert
            success = True

        for attr in ["final_result", "final_element"]:
            try:
                fn = getattr(history, attr, None)
                if callable(fn):
                    value = fn()
                    if value:
                        final_state = str(value)
                        break
            except Exception:
                pass

        return BrowserUseResponse(
            success=success,
            final_state=final_state,
            error=None,
        )

    except Exception as e:
        print("🛑 [browser-use] Fehler:", str(e))
        return BrowserUseResponse(
            success=False,
            final_state="Failed during browser-use execution",
            error=str(e),
        )

    finally:
        await safe_close_browser(browser)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)