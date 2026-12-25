import os
import subprocess
import tempfile
import unittest
from collections import namedtuple
from pathlib import Path
from unittest.mock import patch

from host import connector as c

Use = namedtuple("Use", "total used free")
GB = 2**30


class MachineTest(unittest.TestCase):
    """Computers of many kinds, as files like those of their kernels."""

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        for name, folder in dict(SYS="sys", PROC="proc", UDEV="udev").items():
            p = patch.object(c, name, str(self.root / folder))
            p.start()
            self.addCleanup(p.stop)
        self.sizes = {}
        def usage(place):
            if place not in self.sizes:
                raise PermissionError(place)
            used, free = self.sizes[place]
            return Use((used + free) * GB, used * GB, free * GB)
        p = patch.object(c.shutil, "disk_usage", usage)
        p.start()
        self.addCleanup(p.stop)

    def put(self, files):
        for path, text in files.items():
            file = self.root / path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(f"{text}\n")

    def threads(self, *busy):
        """Threads that were busy for these parts of the last 100 ticks."""
        self.put({"proc/stat": "cpu 0 0 0 0\n" + "\n".join(f"cpu{i} 0 0 0 0 0 0 0 0 0 0" for i in range(len(busy)))})
        before = c.counters()
        self.put({"proc/stat": "cpu 0 0 0 0\n" + "\n".join(f"cpu{i} {n} 0 0 {90 - n} 10 0 0 0 0 0" for i, n in enumerate(busy))})
        return before

    def disk(self, name, sectors, spins=0, removable=0):
        self.put({f"sys/block/{name}/size": sectors, f"sys/block/{name}/removable": removable, f"sys/block/{name}/device/x": "",
                  f"sys/block/{name}/queue/rotational": spins, f"sys/block/{name}/stat": "1 0 0 0 1 0 0 0 0 0 0"})

    def smi(self, output):
        ask = patch.object(c.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, output, ""))
        self.asked = ask.start()
        self.addCleanup(ask.stop)

    def test_nothing_readable(self):
        m = c.machine(c.counters())
        self.assertEqual(set(m), {"os", "up", "cpu", "disks"})
        self.assertEqual((m["cpu"], m["disks"]["count"]), ({}, 0))

    def test_hybrid_laptop(self):
        before = self.threads(50, 10, 90, 0)
        self.put({"sys/devices/cpu_atom/cpus": "2-3", "sys/devices/cpu_core/cpus": "0-1",
                  "proc/cpuinfo": "model name\t: 13th Gen Intel(R) Core(TM) i5-13500HX",
                  "sys/class/hwmon/hwmon0/name": "coretemp", "sys/class/hwmon/hwmon0/temp1_input": 61000,
                  "sys/class/hwmon/hwmon1/name": "acer", "sys/class/hwmon/hwmon1/fan1_input": 1950, "sys/class/hwmon/hwmon1/fan2_input": 0,
                  "sys/class/dmi/id/sys_vendor": "LENOVO", "sys/class/dmi/id/product_name": "21CB0001", "sys/class/dmi/id/product_version": "ThinkPad X1",
                  "sys/class/net/wlan0/device/x": "", "sys/class/net/wlan0/operstate": "up", "sys/class/net/wlan0/phy80211/x": "",
                  "sys/class/net/docker0/operstate": "up",
                  "sys/bus/pci/devices/0000:01:00.0/class": "0x030000", "sys/bus/pci/devices/0000:01:00.0/vendor": "0x10de",
                  "sys/bus/pci/devices/0000:01:00.0/power/runtime_status": "suspended",
                  "udev/+pci:0000:01:00.0": "E:ID_MODEL_FROM_DATABASE=AD107M [GeForce RTX 4050 Max-Q / Mobile]"})
        for i, core in enumerate(("0-1", "0-1", "2", "3")):
            self.put({f"sys/devices/system/cpu/cpu{i}/topology/thread_siblings_list": core})
        self.smi("")
        m = c.machine(before)
        self.assertEqual(m["model"], "ThinkPad X1")
        self.assertEqual(m["cpu"], dict(name="Intel Core i5-13500HX", threads=[50, 10, 90, 0], cores=[1, 2], fast=2, temp=61))
        self.assertEqual(m["fans"], [1950])
        self.assertTrue(m["net"]["wifi"])
        self.assertEqual(m["gpus"], [dict(name="RTX 4050", asleep=True)])
        self.asked.assert_not_called()  # Asking would wake it.

    def test_amd_desktop(self):
        before = self.threads(20, 40)
        gpu = "sys/bus/pci/devices/0000:0b:00.0/"
        self.put({"proc/cpuinfo": "model name\t: AMD Ryzen 9 5950X 16-Core Processor", "sys/class/dmi/id/product_name": "To Be Filled By O.E.M.",
                  "sys/class/hwmon/hwmon2/name": "k10temp", "sys/class/hwmon/hwmon2/temp1_input": 48250,
                  gpu + "class": "0x030000", gpu + "vendor": "0x1002", gpu + "gpu_busy_percent": 37, gpu + "mem_info_vram_used": 2 * GB,
                  gpu + "mem_info_vram_total": 12 * GB, gpu + "hwmon/hwmon4/temp1_input": 55000, gpu + "hwmon/hwmon4/power1_average": 90000000,
                  "udev/+pci:0000:0b:00.0": "E:ID_MODEL_FROM_DATABASE=Navi 22 [Radeon RX 6700 XT]",
                  "sys/bus/pci/devices/0000:00:1f.3/class": "0x040300",
                  "sys/class/power_supply/hidpp_battery_0/type": "Battery", "sys/class/power_supply/hidpp_battery_0/scope": "Device",
                  "sys/class/power_supply/hidpp_battery_0/capacity": 60,
                  "proc/meminfo": "MemTotal: 32000000 kB\nMemAvailable: 20000000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB",
                  "proc/self/mounts": "/dev/mapper/root / ext4 rw 0 0\n/dev/nvme0n1p1 /boot vfat rw 0 0\n/dev/sda1 /mnt/my\\040films ext4 rw 0 0\n"
                                      "/dev/sda1 /srv/a/much/longer/place ext4 rw 0 0\n/dev/loop3 /snap/core squashfs ro 0 0\nnas:/x /mnt/nas nfs rw 0 0\n"
                                      "/dev/sdb1 /run/media/other/secret ext4 rw 0 0"})
        self.disk("nvme0n1", 10**9)
        self.disk("sda", 4 * 10**9, spins=1)
        self.disk("sdc", 10**9, removable=1)
        self.put({"sys/block/zram0/size": 10**9})
        self.sizes = {"/": (100, 300), "/boot": (0.1, 0.4), "/mnt/my films": (900, 100)}
        m = c.machine(before)
        self.assertNotIn("model", m)
        self.assertNotIn("battery", m)
        self.assertNotIn("sticks", m["memory"])
        self.assertEqual(m["cpu"], dict(name="AMD Ryzen 9 5950X", threads=[20, 40], cores=[2], temp=48))
        self.assertEqual(m["gpus"], [dict(name="RX 6700 XT", use=37, memory=2 * GB, total=12 * GB, temp=55, power=90)])
        self.assertEqual([p["name"] for p in m["disks"]["places"]][1:], ["my films"])
        self.assertEqual((m["disks"]["count"], m["disks"]["size"]), (2, 5 * 10**9 * 512))
        self.assertNotIn("kind", m["disks"])

    def test_two_nvidia_cards(self):
        for n in ("01", "0a"):
            self.put({f"sys/bus/pci/devices/0000:{n}:00.0/class": "0x030200", f"sys/bus/pci/devices/0000:{n}:00.0/vendor": "0x10de"})
        self.smi("00000000:0A:00.0, NVIDIA GeForce GTX 1080 Ti, 5, 100, 11264, 40, [N/A]\n00000000:01:00.0, NVIDIA RTX A6000, 99, 40000, 49140, 80, 290.5\n")
        first, second = c.graphics()
        self.assertEqual((first["name"], first["use"], first["power"]), ("RTX A6000", 99, 290.5))
        self.assertEqual((second["name"], second["use"], "power" in second), ("GTX 1080 Ti", 5, False))
        with patch.object(c.subprocess, "run", side_effect=FileNotFoundError):  # The open driver has no such tool.
            self.assertEqual(c.graphics(), [dict(name="NVIDIA GPU")] * 2)

    def test_small_board(self):
        before = self.threads(100)
        self.put({"proc/device-tree/model": "Raspberry Pi 4 Model B Rev 1.4\0", "proc/cpuinfo": "processor\t: 0\nCPU part\t: 0xd08",
                  "sys/class/thermal/thermal_zone0/type": "cpu-thermal", "sys/class/thermal/thermal_zone0/temp": 52300,
                  "proc/self/mounts": "/dev/mmcblk0p2 / ext4 rw 0 0"})
        self.disk("mmcblk0", 6 * 10**7)
        self.sizes = {"/": (10, 20)}
        m = c.machine(before)
        self.assertEqual(m["model"], "Raspberry Pi 4 Model B Rev 1.4")
        self.assertEqual(m["cpu"], dict(threads=[100], cores=[1], temp=52))
        self.assertEqual((m["disks"]["count"], "kind" in m["disks"]), (1, False))

    def test_arm_cores(self):
        self.put({f"sys/devices/system/cpu/cpu{n}/cpu_capacity": 1024 if n > 1 else 400 for n in range(4)})
        self.assertEqual(c.slow_threads({0: 1, 1: 1, 2: 1, 3: 1}), {0, 1})
        self.put({f"sys/devices/system/cpu/cpu{n}/cpu_capacity": 1024 for n in range(4)})
        self.assertEqual(c.slow_threads({0: 1, 1: 1, 2: 1, 3: 1}), set())

    def test_pools_and_images(self):
        self.put({"proc/self/mounts": "tank/ROOT/debian / zfs rw 0 0\ntank/home /home zfs rw 0 0\nbackup /backup zfs rw 0 0"})
        self.sizes = {"/": (50, 50), "/home": (60, 50), "/backup": (1, 9)}
        self.assertEqual([p["name"] for p in c.storage("Debian", [])["places"]], ["Debian", "backup"])
        self.put({"proc/self/mounts": "composefs / overlay ro 0 0\n/dev/sda3 /sysroot btrfs rw 0 0\n/dev/sda3 /var/home btrfs rw 0 0"})
        self.sizes = {"/sysroot": (50, 50), "/var/home": (50, 50)}
        self.assertEqual([p["name"] for p in c.storage("Fedora", [])["places"]], ["Fedora"])

    def test_batteries(self):
        def one(name, now, full, new, status, kind="energy"):
            self.put({f"sys/class/power_supply/{name}/{k}": v for k, v in {
                "type": "Battery", "capacity": round(100 * now / full), "status": status, "cycle_count": 10,
                f"{kind}_now": now, f"{kind}_full": full, f"{kind}_full_design": new}.items()})
        self.put({"sys/class/power_supply/AC/type": "Mains"})
        self.assertIsNone(c.battery())
        one("macsmc-battery", 40, 80, 100, "Charging", "charge")
        self.assertEqual(c.battery(), dict(level=50, charging=True, health=80, cycles=10))
        one("BAT1", 20, 20, 20, "Discharging", "charge")
        self.assertEqual(c.battery(), dict(level=60, charging=False, health=83, cycles=10))

    def test_memory_slots(self):
        self.put({"proc/meminfo": "MemTotal: 16000000 kB\nMemAvailable: 4000000 kB",
                  "udev/+dmi:id": f"E:MEMORY_DEVICE_0_SIZE={8 * GB}\nE:MEMORY_DEVICE_0_TYPE=DDR4\nE:MEMORY_DEVICE_0_SPEED_MTS=3200\n"
                                  f"E:MEMORY_DEVICE_1_PRESENT=0\nE:MEMORY_DEVICE_2_SIZE={16 * GB}\nE:MEMORY_DEVICE_2_CONFIGURED_SPEED_MTS=Unknown"})
        m = c.memory([])
        self.assertEqual((m["slots"], m["used"]), (3, 12000000 * 1024))
        self.assertEqual(m["sticks"], [dict(size=8 * GB, type="DDR4", speed=3200), dict(size=16 * GB)])

    def test_strange_hardware_keeps_the_programs(self):
        with patch.object(c, "machine", side_effect=ValueError), patch.object(c, "usage", return_value=[1]):
            self.assertEqual(c.overview(), dict(programs=[1]))


class ThisComputerTest(unittest.TestCase):
    def test_real(self):
        import json
        found = c.handle(dict(op="usage"))
        self.assertTrue(found["programs"])
        m = json.loads(json.dumps(found["machine"]))
        self.assertEqual(len(m["cpu"]["threads"]), os.cpu_count())
        self.assertTrue(all(0 <= v <= 100 for v in m["cpu"]["threads"]))
        self.assertGreater(m["memory"]["total"], m["memory"]["used"])
