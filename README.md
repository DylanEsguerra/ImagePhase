# ImagePhase

ImagePhase pairs Dylan Esguerra’s ink drawings with Ising simulations driven by the drawings. The static gallery is in [`docs/`](docs/index.html), with Robert May and Richard Feynman leading the collection.

## Gallery and offline renderer

From a fresh clone, serve the included gallery with `python3 -m http.server 8000 --directory docs` and visit [localhost:8000](http://localhost:8000/). Python 3 is all you need to view the included pages and media.

### Live portraits

The collection shares a 240 × 320 opening lattice sampled after 500 sweeps at zero field, with temperature 3.4 and coupling 1.5. The landscape drawings use the same lattice transposed to 320 × 240. **Start** ramps up the ink and paper bias over 30 sweeps. **Stop** brings it back to zero. The spins keep evolving through both ramps. **Live simulation settings** lets you adjust temperature, coupling, field strength, update speed, and the seed used by **Restart**.

Each scientist page places the original drawing alongside three synchronized simulations. The default comparison varies temperature at fixed coupling. The **Vary** menu can switch to comparing neighbor coupling at fixed temperature. Each panel starts from the same spin configuration and uses the same sequence of proposed sites and random draws. Use the homepage simulation to set individual parameters directly.

The commented [browser worker](gallery_templates/live-worker.js) computes the local Metropolis flips. [gallery.py](gallery.py) builds the opening lattice and drawing field maps. After changing those settings or the source drawings, run `python gallery.py --live-assets` and `python gallery.py --site-only` in the gallery environment below.

### Building the gallery

To rebuild the media, use Python 3.12 and install the gallery dependencies. Install a current [FFmpeg build](https://ffmpeg.org/download.html) with the `libx264` encoder available on your `PATH`. Check with `ffmpeg -version` and `ffmpeg -h encoder=libx264`. Place the original JPEGs named in [portraits.json](portraits.json) at the repo root. The raw photos are local inputs. The published drawings are cleaned, metadata-free WebP exports.

```sh
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements-gallery.txt
python gallery.py
```

Render selected portraits with `python gallery.py --media-only robert-may richard-feynman`. Add `--output .build/preview` to compare settings away from the gallery, or run `python gallery.py --site-only` to refresh the HTML with the existing media. The grayscale PNGs and binary field previews are in `.build/rasters/`. Each published `run.json` records the seed, parameters, and attempted flip count for each video frame before the final hold.

### Tuning an Ising run

From the gallery environment above, render two versions of Robert May into separate folders. This example changes the drawing's influence while holding the seed and other settings fixed.

```sh
python gallery.py --media-only --output .build/may-baseline robert-may
python gallery.py --media-only --output .build/may-weaker-field --field-strength 1.4 robert-may
```

Open `assets/robert-may/emergence.mp4` inside each output folder. The video starts from the same random lattice in both runs. Change one flag at a time to see its effect.

| Control | Gallery default | What to try |
| --- | ---: | --- |
| `--width`, `--height` | 240 × 320 | Use `--width 120 --height 160` for 19,200 spins instead of 76,800. Larger lattices preserve finer strokes and take more work per sweep. The landscape drawings swap width and height. |
| `--coupling` | 1.5 | Try 2.0 to favor larger patches of matching spins relative to the drawing. Set it to 0 to see the effect of the field alone. |
| `--field-strength` | 2.2 | Lower it to give neighbors more influence. Set it to 0 to watch spins order without a bias from the drawing. |
| `--temperature` | 1.8 | Higher values make energy-increasing flips more likely, so the image can keep flickering. At 0, only flips that keep or lower the energy are accepted. |
| `--seed` | 42 | Try `--seed 43` for a different starting lattice and sequence of proposals and random draws. Reuse a seed to compare settings on the same lattice dimensions. |
| `--sweeps` | 18 | Increase to run the model further. One sweep means as many flip attempts as there are spins. More sweeps pack more simulation time into the same number of video frames. |
| `--fps` | 12 | Use `--fps 18` for faster playback of the same captured frames. This changes the clip from 12.5 seconds to about 8.3 seconds. |
| `--timeline-power` | 2.4 | Use 1 to space frames evenly in simulation time. Larger values give the opening noise and early changes more screen time while ending at the same sweep. |

For each proposed flip, the energy change is `ΔE = 2 sᵢ (J ∑ sⱼ + hᵢ)`. The sum runs over the four neighbors. `J` is the coupling. The drawing sets `hᵢ` to the negative field strength for ink and the positive field strength for paper. A flip with positive `ΔE` is accepted with probability `exp(-ΔE/T)` at temperature `T > 0`. The balance between coupling, field strength, and temperature determines how much the spins follow their neighbors, the drawing, or thermal fluctuations.

Read [ising.py](ising.py) for the Hamiltonian, local energy change, and Metropolis rule. Read [gallery.py](gallery.py) for the image-to-field conversion and frame sampling. Run `python -m unittest discover -s tests` to check the simulation.

To publish, commit the generated `docs/` files and configure GitHub Pages to deploy from the repository’s publishing branch and `/docs`. Asset links are relative and work under a project subpath such as `/ImagePhase/`.

## Original Flask demo

This Flask app simulates the behavior of the Ising model over an external magnetic field of an uploaded image. The Ising model is the primary thermodynamic model used to understand phase transitions and describes the behavior of magnetic materials at a given temperature. In the Ising model, magnetic spins interact with their nearest neighbors and with an external magnetic field. Here, the external field is an image uploaded by the user. The result is an interesting visualization where the uploaded image seems to appear from the mist as the Ising model's spins align.

[Code Availability](https://github.com/DylanEsguerra/ImagePhase)


![Van Gogh Animation](static/vg_animation.gif)

### How it works:

1. **Upload Image:**
   - Users can upload an image (in .png format) to the app.
   - The uploaded image is converted into a binary representation, where pixels above a certain threshold are considered as spin up and pixels below the threshold are considered as spin down.

2. **Simulation Parameters:**
   - Users can set various simulation parameters:
     - **Temperature:** Higher temperatures introduce more randomness to the system.
     - **Number of Steps:** The number of steps in the simulation.
     - **Downsample Factor:** Determines the size of the visualization. Increase this if the simulation is taking too long.
     - **Initial Spin Probability:** Probability of a pixel being initially spin up.
     - **Pixel Threshold:** Adjusts the sensitivity of grayscale image pixels, lower = more white pixels
     - **External Field Weight:** Dictates how much force the external magnetic field exerts on the system.

3. **Start Simulation:**
   - After setting the parameters and uploading an image, users can start the simulation.
   - The app runs the Ising model simulation and generates an animated GIF that visualizes the evolution of the spin configuration over time.

4. **Simulation Visualization:**
   - The animated GIF is displayed to the user, showing the changing spin configuration over the course of the simulation.

### Files and Folders:
- `flask_app.py`: Contains the Flask application code.
- `static/`: Folder for storing the animation.
- `templates/`: Folder for storing HTML templates.
- `uploads/`: Folder for temporarily storing uploaded images.
- `requirements.txt`: Contains a list of required Python packages for running the app.



### Usage Instructions:

1. **Clone the Repository:**
  
   
2. **Install Required Packages:**
   ```bash
   python -m pip install --upgrade pip
   python -m pip install -r requirements.txt
   ```

3. **Run the Flask App:**
   ```bash
   python flask_app.py
   ```

4. **Open the Local Server:**
   - Once the app is running, open a web browser and go to `http://127.0.0.1:5000` or `http://localhost:5000`.
   - Follow the instructions on the web page to upload an image and start the simulation.

### Example Uploaded Image and Resulting GIF:

- Uploaded Image: ![Van Gogh PNG](uploads/van_gogh.png)

- Resulting GIF: ![Van Gogh Animation](static/vg_animation.gif)

### Authors:
- Dylan Esguerra

## References

Halim, Siana. “MODIFIED ISING MODEL for GENERATING BINARY IMAGES.” Jurnal Informatika, vol. 8, no. 2, 2007, pp. 115–118, ojs.petra.ac.id/ojsnew/index.php/inf/article/view/16776, https://doi.org/10.9744/informatika.8.2.pp. Accessed 12 May 2024.

Luke Polson. “Youtube_channel/Python Metaphysics Series/Vid14.Ipynb at Main · Lukepolson/Youtube_channel.” GitHub, 2023, github.com/lukepolson/youtube_channel/blob/main/Python%20Metaphysics%20Series/vid14.ipynb.

Meurice, Yannick. “Making Digital Aquatint with the Ising Model.” American Journal of Physics, vol. 90, no. 2, Feb. 2022, pp. 87–92, https://doi.org/10.1119/10.0006525. Accessed 8 June 2022.
