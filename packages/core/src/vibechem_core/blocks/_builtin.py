# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/_builtin.py
"""The list of built-in blocks behind :func:`vibechem_core.blocks.default_registry`."""

from __future__ import annotations

from vibechem_core.blocks.data.average import Average
from vibechem_core.blocks.data.dataset import Dataset
from vibechem_core.blocks.data.impute import Impute
from vibechem_core.blocks.data.interpolate import Interpolate
from vibechem_core.blocks.data.select import Select
from vibechem_core.blocks.data.transform_columns import TransformColumns
from vibechem_core.blocks.explore.correlation import Correlation
from vibechem_core.blocks.explore.hierarchical import HierarchicalClustering
from vibechem_core.blocks.explore.integrate import BandIntegration
from vibechem_core.blocks.explore.kmeans import KMeans
from vibechem_core.blocks.explore.pca import PCA
from vibechem_core.blocks.explore.snr import SNR
from vibechem_core.blocks.model.elastic_net import ElasticNet
from vibechem_core.blocks.model.knn import KNN
from vibechem_core.blocks.model.lasso import Lasso
from vibechem_core.blocks.model.lda import LDA
from vibechem_core.blocks.model.mlr import MLR
from vibechem_core.blocks.model.pca_lda import PCALDA
from vibechem_core.blocks.model.pcr import PCR
from vibechem_core.blocks.model.pls import PLS
from vibechem_core.blocks.model.plsda import PLSDA
from vibechem_core.blocks.model.qda import QDA
from vibechem_core.blocks.model.ridge import Ridge
from vibechem_core.blocks.model.simca import SIMCA
from vibechem_core.blocks.plot.bar import BarPlot
from vibechem_core.blocks.plot.box import BoxPlot
from vibechem_core.blocks.plot.combine import CombinePlots
from vibechem_core.blocks.plot.distribution import DistributionPlot
from vibechem_core.blocks.plot.heatmap import HeatmapPlot
from vibechem_core.blocks.plot.line import LinePlot
from vibechem_core.blocks.plot.linear_projection import LinearProjectionPlot
from vibechem_core.blocks.plot.scatter import ScatterPlot
from vibechem_core.blocks.plot.spectra import SpectraPlot
from vibechem_core.blocks.plot.spectral_map import SpectralMapPlot
from vibechem_core.blocks.plot.violin import ViolinPlot
from vibechem_core.blocks.preprocess.baseline import BaselineCorrection
from vibechem_core.blocks.preprocess.convert import Convert
from vibechem_core.blocks.preprocess.cut import Cut
from vibechem_core.blocks.preprocess.despike import Despike
from vibechem_core.blocks.preprocess.detrend import Detrend
from vibechem_core.blocks.preprocess.emsc import EMSC
from vibechem_core.blocks.preprocess.msc import MSC
from vibechem_core.blocks.preprocess.normalise import Normalise, NormaliseReference
from vibechem_core.blocks.preprocess.pca_denoise import PCADenoise
from vibechem_core.blocks.preprocess.savgol import SavitzkyGolay
from vibechem_core.blocks.preprocess.scaling import (
    Autoscale,
    MeanCentre,
    Pareto,
    RangeScale,
    Scale,
)
from vibechem_core.blocks.preprocess.shift_scale import ShiftScale
from vibechem_core.blocks.preprocess.smooth import Smooth
from vibechem_core.blocks.preprocess.snv import SNV
from vibechem_core.blocks.select.cars import CARS
from vibechem_core.blocks.select.ipls import IPLS
from vibechem_core.blocks.select.jackknife import Jackknife
from vibechem_core.blocks.select.selectivity_ratio import SelectivityRatio
from vibechem_core.blocks.select.spa import SPA
from vibechem_core.blocks.select.vip import VIP
from vibechem_core.blocks.split.by_column import SplitByColumn
from vibechem_core.blocks.split.by_group import SplitByGroup
from vibechem_core.blocks.split.duplex import Duplex
from vibechem_core.blocks.split.kennard_stone import KennardStone
from vibechem_core.blocks.split.random_split import RandomSplit
from vibechem_core.blocks.split.spxy import SPXY
from vibechem_core.blocks.stats.anova import Anova
from vibechem_core.blocks.stats.correlation import CorrelationTest
from vibechem_core.blocks.stats.describe import Describe
from vibechem_core.blocks.stats.group_tests import GroupTests
from vibechem_core.blocks.stats.normality import NormalityTest
from vibechem_core.blocks.stats.rank_tests import RankTests
from vibechem_core.blocks.stats.ttest import TTest
from vibechem_core.blocks.validate.compare import ModelComparison
from vibechem_core.blocks.validate.cv import CrossValidation
from vibechem_core.blocks.validate.folds import (
    ContiguousBlocks,
    GroupKFold,
    KFold,
    LeaveOneOut,
    MonteCarloCV,
    RepeatedKFold,
    VenetianBlinds,
)
from vibechem_core.blocks.validate.grid_search import GridSearch
from vibechem_core.blocks.validate.iso12099 import ISO12099Test
from vibechem_core.blocks.validate.nested_cv import NestedCV
from vibechem_core.blocks.validate.permutation import PermutationTest
from vibechem_core.blocks.validate.test_set import TestSet
from vibechem_core.blocks.validate.validation import ValidationBlock
from vibechem_core.registry import Registry


def build_registry() -> Registry:
    registry = Registry()
    for block in (
        Dataset, Select, Interpolate, Average, Impute, TransformColumns, PLS, PLSDA, PCR, MLR, LDA, QDA, PCALDA, KNN, SIMCA, Ridge, Lasso, ElasticNet, Cut, Detrend, MSC, SavitzkyGolay, Autoscale, MeanCentre, Pareto,
        SNV, KennardStone, RandomSplit, SPXY, Duplex, SplitByGroup, SplitByColumn,
        CrossValidation, ContiguousBlocks, GroupKFold, KFold, LeaveOneOut, MonteCarloCV,
        RepeatedKFold, VenetianBlinds, GridSearch, NestedCV, PermutationTest, TestSet,
        ValidationBlock,
        ModelComparison, ISO12099Test, PCA,
        HierarchicalClustering, KMeans, Correlation, SNR, BandIntegration, Smooth, Convert,
        ShiftScale, RangeScale, Scale, Normalise, NormaliseReference, EMSC, Despike, PCADenoise,
        BaselineCorrection, VIP, SelectivityRatio, Jackknife, IPLS, SPA, CARS,
        Describe, NormalityTest, TTest, Anova, GroupTests, RankTests, CorrelationTest,
        SpectraPlot, ScatterPlot, BoxPlot, ViolinPlot, DistributionPlot, BarPlot, LinePlot,
        HeatmapPlot, SpectralMapPlot, LinearProjectionPlot, CombinePlots,
    ):  # fmt: skip
        registry.register(block)
    return registry
