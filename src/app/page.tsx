"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

type Theme = "light" | "dark";
type TaskFilter = "all" | "remaining" | "completed";
type Screen = "tasks" | "focus";
type DeferredInstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

type Task = {
  id: string;
  text: string;
  completed: boolean;
  addedAt?: number;
};

const TASK_STORAGE_KEY = "unclutter.tasks";
const THEME_STORAGE_KEY = "unclutter.theme";
const INITIAL_DURATION = 25 * 60;
const TIMER_TICK_COUNT = 61;
const EMPTY_TASKS: Task[] = [];

const filterOptions: { value: TaskFilter; label: string }[] = [
  { value: "all", label: "All tasks" },
  { value: "remaining", label: "Remaining" },
  { value: "completed", label: "Completed" },
];

function isTask(value: unknown): value is Task {
  if (!value || typeof value !== "object") return false;
  const task = value as Record<string, unknown>;
  return (
    typeof task.id === "string" &&
    typeof task.text === "string" &&
    typeof task.completed === "boolean" &&
    (task.addedAt === undefined || typeof task.addedAt === "number")
  );
}

let taskSnapshot: Task[] = EMPTY_TASKS;
let taskSnapshotStorageValue: string | null | undefined;
let taskStorageReadFailed = false;
const taskListeners = new Set<() => void>();

function getTasksSnapshot(): Task[] {
  if (typeof window === "undefined" || taskStorageReadFailed) return taskSnapshot;

  let stored: string | null;
  try {
    stored = window.localStorage.getItem(TASK_STORAGE_KEY);
  } catch (error) {
    taskStorageReadFailed = true;
    console.error("Could not load saved tasks.", error);
    return taskSnapshot;
  }
  if (stored === taskSnapshotStorageValue) return taskSnapshot;

  taskSnapshotStorageValue = stored;
  try {
    const parsed: unknown = stored ? JSON.parse(stored) : [];
    taskSnapshot = Array.isArray(parsed) ? parsed.filter(isTask) : [];
  } catch (error) {
    console.error("Could not load saved tasks.", error);
    taskSnapshot = [];
  }
  return taskSnapshot;
}

function getServerTasksSnapshot(): Task[] {
  return EMPTY_TASKS;
}

function subscribeToTasks(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  taskListeners.add(listener);
  const handleStorage = (event: StorageEvent) => {
    if (event.key === TASK_STORAGE_KEY || event.key === null) listener();
  };
  window.addEventListener("storage", handleStorage);
  return () => {
    taskListeners.delete(listener);
    window.removeEventListener("storage", handleStorage);
  };
}

function updateTasks(update: (currentTasks: Task[]) => Task[]): void {
  const nextTasks = update(getTasksSnapshot());
  taskSnapshot = nextTasks;
  try {
    const serialized = JSON.stringify(nextTasks);
    window.localStorage.setItem(TASK_STORAGE_KEY, serialized);
    taskSnapshotStorageValue = serialized;
    taskStorageReadFailed = false;
  } catch (error) {
    console.error("Could not save tasks.", error);
  }
  taskListeners.forEach((listener) => listener());
}

let themeOverride: Theme | null = null;
let themeStorageReadFailed = false;

function getThemeSnapshot(): Theme {
  if (typeof window === "undefined") return "light";
  if (themeOverride) return themeOverride;

  let savedTheme: string | null = null;
  if (!themeStorageReadFailed) {
    try {
      savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    } catch (error) {
      themeStorageReadFailed = true;
      console.error("Could not load theme preference.", error);
    }
  }
  if (savedTheme === "light" || savedTheme === "dark") return savedTheme;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function getServerThemeSnapshot(): Theme {
  return "light";
}

function subscribeToTheme(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const handleStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) {
      themeOverride = null;
      listener();
    }
  };
  const handlePreference = () => listener();
  window.addEventListener("storage", handleStorage);
  window.addEventListener("unclutter-theme-change", handlePreference);
  mediaQuery.addEventListener("change", listener);
  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener("unclutter-theme-change", handlePreference);
    mediaQuery.removeEventListener("change", listener);
  };
}

function saveThemePreference(theme: Theme): void {
  themeOverride = theme;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch (error) {
    console.error("Could not save theme preference.", error);
  }
  window.dispatchEvent(new Event("unclutter-theme-change"));
}

function getInstallationSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  const navigatorWithStandalone = window.navigator as Navigator & {
    standalone?: boolean;
  };
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    navigatorWithStandalone.standalone === true
  );
}

function getServerInstallationSnapshot(): boolean {
  return false;
}

function subscribeToInstallation(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const displayMode = window.matchMedia("(display-mode: standalone)");
  window.addEventListener("appinstalled", listener);
  displayMode.addEventListener("change", listener);
  return () => {
    window.removeEventListener("appinstalled", listener);
    displayMode.removeEventListener("change", listener);
  };
}

function formatAddedTime(timestamp: number): string | null {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

export default function Home() {
  const tasks = useSyncExternalStore(
    subscribeToTasks,
    getTasksSnapshot,
    getServerTasksSnapshot,
  );
  const theme = useSyncExternalStore(
    subscribeToTheme,
    getThemeSnapshot,
    getServerThemeSnapshot,
  );
  const isInstalled = useSyncExternalStore(
    subscribeToInstallation,
    getInstallationSnapshot,
    getServerInstallationSnapshot,
  );
  const [taskText, setTaskText] = useState("");
  const [removingTaskIds, setRemovingTaskIds] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<TaskFilter>("all");
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [screen, setScreen] = useState<Screen>("tasks");
  const [now, setNow] = useState<Date | null>(null);
  const [duration, setDuration] = useState(INITIAL_DURATION);
  const [remaining, setRemaining] = useState(INITIAL_DURATION);
  const [running, setRunning] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [installPrompt, setInstallPrompt] =
    useState<DeferredInstallPrompt | null>(null);
  const [installMessage, setInstallMessage] = useState("");

  const taskInputRef = useRef<HTMLInputElement>(null);
  const filterControlRef = useRef<HTMLDivElement>(null);
  const filterButtonRef = useRef<HTMLButtonElement>(null);
  const timerDialRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{ x: number; y: number; minutes: number } | null>(
    null,
  );
  const lastCenterTapRef = useRef<number | null>(null);
  const endsAtRef = useRef<number | null>(null);
  const timerIntervalRef = useRef<number | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const handleInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as DeferredInstallPrompt);
    };
    const handleInstalled = () => setInstallPrompt(null);
    window.addEventListener("beforeinstallprompt", handleInstallPrompt);
    window.addEventListener("appinstalled", handleInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleInstallPrompt);
      window.removeEventListener("appinstalled", handleInstalled);
    };
  }, []);

  useEffect(() => {
    const updateDate = () => setNow(new Date());
    updateDate();
    const intervalId = window.setInterval(updateDate, 60 * 1000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    if (!filterMenuOpen) return;
    const closeOnOutsideClick = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && !filterControlRef.current?.contains(target)) {
        setFilterMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, [filterMenuOpen]);

  const prepareCompletionSound = useCallback(() => {
    try {
      const audioContext =
        audioContextRef.current ?? new window.AudioContext();
      audioContextRef.current = audioContext;
      if (audioContext.state === "suspended") {
        void audioContext.resume().catch((error: unknown) => {
          console.error("Could not enable focus completion beep.", error);
        });
      }
    } catch (error) {
      console.error("Could not prepare focus completion beep.", error);
    }
  }, []);

  const playCompletionSound = useCallback(async () => {
    try {
      const audioContext = audioContextRef.current;
      if (!audioContext) {
        throw new Error("Audio was not enabled when the timer started.");
      }
      if (audioContext.state === "suspended") await audioContext.resume();
      if (audioContext.state !== "running") {
        throw new Error(`Audio context is ${audioContext.state}.`);
      }

      const startTime = audioContext.currentTime + 0.02;
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(880, startTime);
      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.exponentialRampToValueAtTime(0.12, startTime + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.5);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start(startTime);
      oscillator.stop(startTime + 0.51);
    } catch (error) {
      console.error("Could not play focus completion beep.", error);
    }
  }, []);

  useEffect(() => {
    if (!running) return;
    const tick = () => {
      const endsAt = endsAtRef.current;
      if (endsAt === null) return;
      const nextRemaining = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      setRemaining(nextRemaining);
      if (nextRemaining === 0) {
        endsAtRef.current = null;
        setRunning(false);
        setCompleted(true);
        void playCompletionSound();
      }
    };
    const intervalId = window.setInterval(tick, 250);
    timerIntervalRef.current = intervalId;
    tick();
    return () => {
      window.clearInterval(intervalId);
      if (timerIntervalRef.current === intervalId) timerIntervalRef.current = null;
    };
  }, [playCompletionSound, running]);

  useEffect(
    () => () => {
      if (audioContextRef.current) {
        void audioContextRef.current.close();
      }
    },
    [],
  );

  const setDurationInMinutes = useCallback((minutes: number) => {
    const nextDuration = minutes * 60;
    if (
      !Number.isSafeInteger(minutes) ||
      minutes < 1 ||
      !Number.isSafeInteger(nextDuration * 1000)
    ) {
      return;
    }
    setDuration(nextDuration);
    setRemaining(nextDuration);
    setCompleted(false);
  }, []);

  const handlePlayPause = () => {
    setCompleted(false);
    if (running) {
      if (timerIntervalRef.current !== null) {
        window.clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
      }
      const endsAt = endsAtRef.current;
      if (endsAt !== null) {
        setRemaining(Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)));
      }
      endsAtRef.current = null;
      setRunning(false);
      return;
    }
    prepareCompletionSound();
    const nextRemaining = remaining === 0 ? duration : remaining;
    setRemaining(nextRemaining);
    endsAtRef.current = Date.now() + nextRemaining * 1000;
    setRunning(true);
  };

  const resetTimer = () => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    endsAtRef.current = null;
    setRunning(false);
    setRemaining(duration);
    setCompleted(false);
  };

  const adjustDurationByFive = (minutes: number) => {
    if (running) return;
    setDurationInMinutes(Math.max(1, duration / 60 + minutes));
  };

  const handleDialPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (running || (event.pointerType === "mouse" && event.button !== 0)) return;
    dragStartRef.current = {
      x: event.clientX,
      y: event.clientY,
      minutes: duration / 60,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleDialPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const dragStart = dragStartRef.current;
    if (!dragStart || running) return;
    const minuteChange = Math.trunc((event.clientX - dragStart.x) / 12);
    const nextMinutes = Math.max(1, dragStart.minutes + minuteChange);
    if (nextMinutes !== duration / 60) setDurationInMinutes(nextMinutes);
  };

  const stopDialDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const dragStart = dragStartRef.current;
    dragStartRef.current = null;
    if (event.type === "pointerup" && dragStart && !running) {
      const bounds = event.currentTarget.getBoundingClientRect();
      const centerX = bounds.left + bounds.width / 2;
      const centerY = bounds.top + bounds.height / 2;
      const centeredTap =
        Math.hypot(event.clientX - centerX, event.clientY - centerY) <=
        bounds.width * 0.22;
      const stationaryTap =
        Math.hypot(event.clientX - dragStart.x, event.clientY - dragStart.y) <=
        8;
      const tappedAt = Date.now();

      if (centeredTap && stationaryTap) {
        const previousTap = lastCenterTapRef.current;
        if (previousTap !== null && tappedAt - previousTap <= 350) {
          lastCenterTapRef.current = null;
          setDurationInMinutes(1);
        } else {
          lastCenterTapRef.current = tappedAt;
        }
      } else {
        lastCenterTapRef.current = null;
      }
    } else {
      lastCenterTapRef.current = null;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleDialKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (running) return;
    const minuteChange =
      event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (minuteChange === 0) return;
    event.preventDefault();
    setDurationInMinutes(Math.max(1, duration / 60 + minuteChange));
  };

  const addTask = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = taskText.trim();
    if (!text) return;
    const id =
      window.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
    updateTasks((currentTasks) => [
      ...currentTasks,
      { id, text, completed: false, addedAt: Date.now() },
    ]);
    setTaskText("");
    taskInputRef.current?.focus();
  };

  const toggleTask = (taskId: string) => {
    updateTasks((currentTasks) =>
      currentTasks.map((task) =>
        task.id === taskId ? { ...task, completed: !task.completed } : task,
      ),
    );
  };

  const deleteTask = (taskId: string) => {
    setRemovingTaskIds((currentIds) => new Set(currentIds).add(taskId));
    window.setTimeout(() => {
      updateTasks((currentTasks) =>
        currentTasks.filter((task) => task.id !== taskId),
      );
      setRemovingTaskIds((currentIds) => {
        const nextIds = new Set(currentIds);
        nextIds.delete(taskId);
        return nextIds;
      });
    }, 180);
  };

  const changeTheme = () => {
    const nextTheme = theme === "dark" ? "light" : "dark";
    saveThemePreference(nextTheme);
  };

  const handleInstall = async () => {
    setInstallMessage("");
    if (installPrompt) {
      try {
        await installPrompt.prompt();
        const { outcome } = await installPrompt.userChoice;
        setInstallPrompt(null);
        if (outcome === "accepted") {
          setInstallMessage("UnClutter was added to your home screen.");
        }
      } catch (error) {
        console.error("Could not start app installation.", error);
        setInstallMessage(
          "Could not start installation. Use your browser menu to install.",
        );
      }
      return;
    }

    const isIOS =
      /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    setInstallMessage(
      isIOS
        ? "Tap Share, then Add to Home Screen to install UnClutter."
        : "Open your browser menu and choose Install app or Add to Home Screen.",
    );
  };

  const visibleTasks = tasks.filter((task) => {
    if (filter === "remaining") return !task.completed;
    if (filter === "completed") return task.completed;
    return true;
  });
  const currentFilterLabel =
    filterOptions.find((option) => option.value === filter)?.label ?? "All tasks";
  const weekday = now
    ? new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(now)
    : "";
  const monthDay = now
    ? new Intl.DateTimeFormat("en-US", {
        month: "long",
        day: "2-digit",
      }).format(now)
    : "";
  const dateTime = now
    ? [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, "0"),
        String(now.getDate()).padStart(2, "0"),
      ].join("-")
    : undefined;
  const fullDate = now
    ? new Intl.DateTimeFormat("en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
      }).format(now)
    : undefined;
  const hour = now?.getHours();
  const greeting =
    hour === undefined
      ? ""
      : hour >= 5 && hour < 12
        ? "Good morning"
        : hour >= 12 && hour < 18
          ? "Good afternoon"
          : "Good night";
  const elapsedTicks = Math.floor(
    (duration > 0 ? (duration - remaining) / duration : 0) * TIMER_TICK_COUNT,
  );
  const timerMinutes = Math.ceil(remaining / 60);
  const timerMinutesText = String(timerMinutes).padStart(2, "0");
  const playPauseLabel = running ? "Pause focus timer" : "Start focus timer";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand">
            <span className="brand-accent">Un</span>Clutter
          </div>
          <span className="brand-byline">by abhayrajsingh</span>
        </div>
        <div className="topbar-actions">
          {!isInstalled && (
            <button
              className="install-button"
              type="button"
              aria-label="Install UnClutter"
              title="Install UnClutter"
              onClick={handleInstall}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 3v12m0 0 4-4m-4 4-4-4M5 19h14" />
              </svg>
              <span>Install</span>
            </button>
          )}
          <button
            className="theme-toggle"
            type="button"
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            title="Toggle light and dark mode"
            onClick={changeTheme}
          >
            <svg
              id="themeIcon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {theme === "dark" ? (
                <path d="M20.2 15.1A8.5 8.5 0 0 1 8.9 3.8 8.5 8.5 0 1 0 20.2 15.1Z" />
              ) : (
                <>
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" />
                </>
              )}
            </svg>
          </button>
        </div>
      </header>
      {installMessage && (
        <p className="install-feedback" role="status">
          {installMessage}
        </p>
      )}

      <nav className="screen-switcher" aria-label="Choose screen" role="tablist">
        <button
          className="switch-button"
          id="tasksTab"
          type="button"
          role="tab"
          aria-selected={screen === "tasks"}
          aria-controls="tasksScreen"
          onClick={() => setScreen("tasks")}
        >
          Tasks
        </button>
        <button
          className="switch-button"
          id="focusTab"
          type="button"
          role="tab"
          aria-selected={screen === "focus"}
          aria-controls="focusScreen"
          onClick={() => setScreen("focus")}
        >
          Focus
        </button>
      </nav>

      <main>
        <section
          className="screen"
          id="tasksScreen"
          role="tabpanel"
          aria-labelledby="tasksTab"
          hidden={screen !== "tasks"}
        >
          <div className="date-heading">
            <h1 id="weekdayHeading">{weekday}</h1>
            <time className="current-date" id="calendarDate" dateTime={dateTime} aria-label={fullDate}>
              <span>{monthDay}</span>
              <span>{now?.getFullYear()}</span>
            </time>
          </div>
          <p className="greeting">{greeting}</p>
          <div className="task-toolbar">
            <div className="filter-control" ref={filterControlRef}>
              <button
                className="filter-button"
                id="filterButton"
                ref={filterButtonRef}
                type="button"
                aria-haspopup="menu"
                aria-expanded={filterMenuOpen}
                aria-controls="filterMenu"
                onClick={() => setFilterMenuOpen((isOpen) => !isOpen)}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M4 6h16M7 12h10m-7 6h4" />
                </svg>
                <span>{currentFilterLabel}</span>
              </button>
              <div
                className="filter-menu"
                id="filterMenu"
                role="menu"
                aria-label="Filter tasks"
                hidden={!filterMenuOpen}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setFilterMenuOpen(false);
                    filterButtonRef.current?.focus();
                  }
                }}
              >
                {filterOptions.map((option) => (
                  <button
                    className="filter-option"
                    key={option.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={filter === option.value}
                    onClick={() => {
                      setFilter(option.value);
                      setFilterMenuOpen(false);
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="task-card">
            <ul className="task-list" aria-label="Tasks">
              {visibleTasks.map((task) => {
                const addedTime =
                  typeof task.addedAt === "number"
                    ? formatAddedTime(task.addedAt)
                    : null;
                const addedDate =
                  addedTime !== null && typeof task.addedAt === "number"
                    ? new Date(task.addedAt)
                    : null;
                const rowClassName = [
                  "task-row",
                  task.completed ? "completed" : "",
                  removingTaskIds.has(task.id) ? "removing" : "",
                ]
                  .filter(Boolean)
                  .join(" ");

                return (
                  <li className={rowClassName} key={task.id}>
                    <button
                      className="task-check"
                      type="button"
                      aria-label={
                        task.completed
                          ? `Mark ${task.text} as incomplete`
                          : `Mark ${task.text} as complete`
                      }
                      aria-pressed={task.completed}
                      onClick={() => toggleTask(task.id)}
                    >
                      <svg
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="m3 8 3.2 3.2L13 4.8" />
                      </svg>
                    </button>
                    <span className="task-name">{task.text}</span>
                    {addedTime && addedDate && (
                      <time
                        className="task-time"
                        dateTime={addedDate.toISOString()}
                        aria-label={`Added at ${addedTime}`}
                      >
                        {addedTime}
                      </time>
                    )}
                    <button
                      className="delete-task"
                      type="button"
                      aria-label={`Delete ${task.text}`}
                      onClick={() => deleteTask(task.id)}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M4 7h16M10 11v6m4-6v6M5.5 7l1 14h11l1-14M9 7V4h6v3" />
                      </svg>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
          <form
            className="add-task"
            onSubmit={addTask}
          >
            <input
              ref={taskInputRef}
              type="text"
              placeholder="Add a task"
              aria-label="Add a task"
              autoComplete="off"
              maxLength={240}
              value={taskText}
              onChange={(event) => setTaskText(event.currentTarget.value)}
            />
            <button
              className="add-button"
              type="submit"
              aria-label="Add task"
              title="Add task"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
          </form>
        </section>

        <section
          className="screen focus-screen"
          id="focusScreen"
          role="tabpanel"
          aria-labelledby="focusTab"
          hidden={screen !== "focus"}
        >
          <div className="timer-card">
            <div className="timer-card-controls">
              <button
                className="timer-icon"
                type="button"
                aria-label="Reset timer"
                title="Reset timer"
                onClick={resetTimer}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="m6 6 12 12M18 6 6 18" />
                </svg>
              </button>
              <button
                className="timer-icon"
                type="button"
                aria-label={playPauseLabel}
                title={playPauseLabel}
                onClick={handlePlayPause}
              >
                {running ? (
                  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <rect x="6" y="5" width="4" height="14" rx="1" />
                    <rect x="14" y="5" width="4" height="14" rx="1" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M8 5.5a1 1 0 0 1 1.5-.86l10 6.5a1 1 0 0 1 0 1.72l-10 6.5A1 1 0 0 1 8 18.5z" />
                  </svg>
                )}
              </button>
            </div>
            <div
              className="timer-wrap"
              ref={timerDialRef}
              role="slider"
              aria-label="Focus timer duration"
              aria-describedby="dialInstructions"
              aria-valuemin={1}
              aria-valuenow={Math.ceil(duration / 60)}
              aria-valuetext={`${Math.ceil(duration / 60)} ${Math.ceil(duration / 60) === 1 ? "minute" : "minutes"}`}
              aria-disabled={running}
              tabIndex={0}
              onPointerDown={handleDialPointerDown}
              onPointerMove={handleDialPointerMove}
              onPointerUp={stopDialDrag}
              onPointerCancel={stopDialDrag}
              onKeyDown={handleDialKeyDown}
            >
              <svg className="timer-ring" viewBox="0 0 100 100" aria-hidden="true">
                <defs>
                  <linearGradient id="dial-face-gradient" x1="0" y1="0" x2="0" y2="1">
                    <stop className="dial-gradient-top" offset="0%" />
                    <stop className="dial-gradient-bottom" offset="100%" />
                  </linearGradient>
                </defs>
                <circle className="dial-face" cx="50" cy="50" r="49" />
                <g>
                  {Array.from({ length: TIMER_TICK_COUNT }, (_, index) => {
                    const tickOpacity =
                      Math.round(
                        (0.16 +
                          0.84 *
                            Math.sin(
                              (Math.PI * index) / (TIMER_TICK_COUNT - 1),
                            )) *
                          1000,
                      ) / 1000;
                    return (
                      <line
                        className={`dial-tick${index < elapsedTicks ? " elapsed" : ""}`}
                        key={index}
                        x1="50"
                        x2="50"
                        y1="5"
                        y2="10"
                        opacity={tickOpacity}
                        transform={`rotate(${-120 + index * 4} 50 50)`}
                      />
                    );
                  })}
                </g>
              </svg>
              <div className="timer-display" aria-hidden="true">
                <span className="timer-readout">{timerMinutesText}</span>
                <span className="timer-unit">mins</span>
              </div>
            </div>
            <span className="sr-only" id="dialInstructions">
              Drag left to decrease or right to increase the duration by one
              minute per 12 pixels. Double tap the center to set one minute.
              Use the left and right arrow keys to adjust by one minute.
            </span>
            <div className="timer-adjustments">
              <button
                className="timer-adjustment"
                type="button"
                aria-label="Decrease duration by 5 minutes"
                disabled={running}
                onClick={() => adjustDurationByFive(-5)}
              >
                -5
              </button>
              <button
                className="timer-adjustment"
                type="button"
                aria-label="Increase duration by 5 minutes"
                disabled={running}
                onClick={() => adjustDurationByFive(5)}
              >
                +5
              </button>
            </div>
          </div>
          <p
            className={`completion-message${completed ? " visible" : ""}`}
            role="status"
          >
            Focus complete
          </p>
        </section>
      </main>
    </div>
  );
}
