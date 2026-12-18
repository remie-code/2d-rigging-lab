"""Windows counters for the spawned Unity player. No system timer changes."""
import ctypes as c
from ctypes import wintypes as w


def counter(function):
    value = c.c_longlong()
    if not function(c.byref(value)):
        raise c.WinError()
    return value.value


def qpc():
    return counter(c.windll.kernel32.QueryPerformanceCounter)


def frequency():
    return counter(c.windll.kernel32.QueryPerformanceFrequency)


class Memory(c.Structure):
    _fields_ = [("cb", w.DWORD), ("faults", w.DWORD), ("peak", c.c_size_t),
                ("working", c.c_size_t), ("quota", c.c_size_t * 6), ("private", c.c_size_t)]


def sample(player):
    # Keep the original Popen handle. Never reopen by PID.
    handle = w.HANDLE(int(player._handle))
    times = (c.c_ulonglong * 4)()
    if not c.windll.kernel32.GetProcessTimes(
            handle, *(c.byref(times, 8 * i) for i in range(4))):
        raise c.WinError()
    at = qpc()
    memory = Memory()
    memory.cb = c.sizeof(memory)
    if not c.windll.psapi.GetProcessMemoryInfo(handle, c.byref(memory), memory.cb):
        raise c.WinError()
    return dict(qpc=at, cpu100ns=times[2] + times[3],
                working=memory.working, private=memory.private)
