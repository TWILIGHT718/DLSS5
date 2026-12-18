"""Resolve Chrome's DXGI adapter selection for this launch only."""
from pathlib import Path
import json
import os
import winreg

def chrome_args():
    flags = ["--force-high-performance-gpu", "--use-angle=d3d11"]
    # LUIDs are assigned by Windows and can change after reboot.
    with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\DirectX") as key:
        for index in range(winreg.QueryInfoKey(key)[0]):
            try:
                with winreg.OpenKey(key, winreg.EnumKey(key, index)) as entry:
                    name = winreg.QueryValueEx(entry, "Description")[0]
                    if "GTX 1650" in name:
                        luid = winreg.QueryValueEx(entry, "AdapterLuid")[0]
                        flags.append(f"--use-adapter-luid={luid >> 32},{luid & 0xffffffff}")
                        break
            except OSError:
                continue
    return flags

def options():
    try:
        return chrome_args()
    except OSError:
        return ["--force-high-performance-gpu"]

def browser_path():
    for root in ("ProgramFiles", "ProgramFiles(x86)", "LocalAppData"):
        for sub in ("Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"):
            candidate = Path(os.environ.get(root, "")) / sub
            if candidate.is_file():
                return str(candidate)
    return None

if __name__ == "__main__":
    print(json.dumps(options()))

