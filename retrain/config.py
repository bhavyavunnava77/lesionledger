"""Every number the retraining loop decides by, in one place, with the reason for it."""

# ---- Curation: when does a reader's correction become a training label?
MIN_READERS = 2          # one reader's correction is an opinion; two who agree are a label
MIN_ACTIVE_SECONDS = 20  # a "correction" saved faster than this was not read
LINK_MM = 3.0            # two readers' regions are the same lesion within this distance (the app's own rule)
MIN_PAIR_DICE = 0.5      # below this overlap the two readers did not outline the same thing: adjudicate

# ---- Test set: patients set aside for good, never trained on
TEST_SHARE = 5           # one patient in five
TEST_SALT = "lesionledger-test-v1"  # changing this would reshuffle the test set, so it never changes

# ---- Trigger: retrain on data, not on the calendar
MIN_NEW_SCANS = 50       # fewer new curated scans than this is training on noise
MIN_NEW_PATIENTS = 10    # and they must not all come from two patients
MIN_DAYS_BETWEEN_RUNS = 30
MAX_LAUNCHES_PER_WINDOW = 2  # a run that failed may be started once more in those 30 days; after that a person looks at it

# ---- Gate: when may a candidate replace the current model?
SIZE_BANDS = [("under 5 mm", 0.0, 5.0), ("5 to under 10 mm", 5.0, 10.0), ("10 mm or more", 10.0, 1e9)]
TARGET_BAND = "under 5 mm"     # the band this tool is about: the candidate must be better here
MIN_LESIONS_PER_BAND = 30      # on fewer, a difference between two models is chance; the gate refuses to decide
NO_WORSE_BY = 0.05             # a candidate may not lose more than 5 points of lesions found in any band
MAX_EXTRA_MARKS_INCREASE = 0.25  # nor add more than a quarter of an extra mark per scan
MUST_BEAT_CHANCE = True        # in the target band the candidate's gain must hold when patients are resampled:
BOOTSTRAP_DRAWS = 2000         # the 95% interval of (candidate - current) lesions found, over patients, must lie above zero
