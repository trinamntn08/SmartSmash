"""Fetch pinned research checkpoints locally. Convert the upstream WASB HRNet to ONNX."""
import argparse
import hashlib
from pathlib import Path
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
LAB = ROOT / ".tmp" / "flight-lab"
UPSTREAM = "https://raw.githubusercontent.com/nttcom/WASB-SBDT/923462cacdeb3353b84ddebdedb3f4b7a8553b0f/src/"


def checked(name, url, sha):
    file = LAB / name
    data = file.read_bytes() if file.exists() else urllib.request.urlopen(url, timeout=120).read()
    if hashlib.sha256(data).hexdigest() != sha:
        raise ValueError(f"{name} checksum mismatch. Check the upstream release.")
    if not file.exists():
        file.write_bytes(data)
    return data


def prepare_wasb():
    import torch
    import yaml

    class Config(dict):
        __getattr__ = dict.__getitem__

    def nested(data):
        return Config({k: nested(v) for k, v in data.items()}) if isinstance(data, dict) else data

    source = checked("hrnet.py", UPSTREAM + "models/hrnet.py",
                     "862ce90279a44ad19dd0590e073a8089c1cf4bd79eca0930189dda9106fa83f5")
    settings = checked("wasb.yaml", UPSTREAM + "configs/model/wasb.yaml",
                       "cab434199852e2c6b50aeb9881c0032931d3d2b16492afade6eb8b8866ab07f0")
    checked("wasb-badminton.pth", "https://drive.usercontent.google.com/download?id=17Ac0pO5oryh1JwgwTFQTjOKHY3umbDQu&export=download&confirm=t",
            "2856e3712560afac2be340303b7ff0195894bdfdfd963dcb61df7c284d4b93c8")
    # Only the exact upstream HRNet revision above is loaded, never user-supplied source.
    module = {"__name__": "wasb_hrnet"}
    exec(compile(source, "hrnet.py", "exec"), module)
    net = module["HRNet"](nested(yaml.safe_load(settings)))
    weights = torch.load(LAB / "wasb-badminton.pth", weights_only=True, map_location="cpu")
    net.load_state_dict(weights["model_state_dict"])

    class Output(torch.nn.Module):
        def __init__(self):
            super().__init__()
            self.net = net

        def forward(self, frames):
            return self.net(frames)[0].sigmoid()

    torch.set_num_threads(2)
    file = LAB / "wasb.onnx"
    with torch.inference_mode():
        torch.onnx.export(Output().eval(), torch.zeros(1, 9, 288, 512), str(file),
                          opset_version=17, input_names=["frames"], output_names=["probabilities"], dynamo=False)
    print("WASB", hashlib.sha256(file.read_bytes()).hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", choices=["tracknet", "wasb", "both"])
    model = parser.parse_args().model
    LAB.mkdir(parents=True, exist_ok=True)
    if model in ("tracknet", "both"):
        checked("tracknet3_fp32.onnx",
                "https://huggingface.co/jinergenkai/badminton-analysis-web/resolve/main/tracknet3_fp32.onnx",
                "c0a4248e4626cb14c90375d8304d710caff0ef039590db9e3f515908fb19c513")
    if model in ("wasb", "both"):
        prepare_wasb()
