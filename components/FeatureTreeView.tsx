
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { type WorkItem } from '../types';
import { getWorkItemHierarchy, type HierarchyLink } from '../services/azureDevopsService';
import { CreateChildModal } from './CreateChildModal';

interface FeatureTreeViewProps {
    features: WorkItem[]; 
    pat: string;
    orgName: string;
    projectName: string;
    onNavigateToItem: (item: WorkItem) => void;
}

// Updated interface to hold recursive hour totals
interface TreeNode {
    id: number;
    item: WorkItem;
    children: TreeNode[];
    x: number;
    y: number;
    width: number;
    height: number;
    collapsed: boolean;
    hasHiddenChildren: boolean; // To indicate if we should show the expand button
    totalEstimated: number; 
    totalInvested: number;  
    nodeType: 'Feature' | 'PBI' | 'Week' | 'Task' | 'Bug' | 'Other'; // Explicit type for logic
}

const NODE_WIDTH = 300;
const NODE_HEIGHT = 170;
const HORIZONTAL_SPACING = 100; 
const VERTICAL_SPACING = 40;   

const COMPLETED_STATES = ['done', 'closed', 'resolved', 'removed', 'completed'];

export const FeatureTreeView: React.FC<FeatureTreeViewProps> = ({ features, pat, orgName, projectName, onNavigateToItem }) => {
    const [selectedFeatureId, setSelectedFeatureId] = useState<number | null>(null);
    const [loading, setLoading] = useState(false);
    const [itemsMap, setItemsMap] = useState<Map<number, WorkItem>>(new Map());
    const [links, setLinks] = useState<HierarchyLink[]>([]);
    const [rootNode, setRootNode] = useState<TreeNode | null>(null);
    const [error, setError] = useState<string | null>(null);

    // Collapse State
    const [collapsedIds, setCollapsedIds] = useState<Set<number>>(new Set());

    // Searchable Dropdown State
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const [projectSearch, setProjectSearch] = useState('');
    const dropdownRef = useRef<HTMLDivElement>(null);

    // Pan & Zoom State
    const [scale, setScale] = useState(0.8);
    const [translate, setTranslate] = useState({ x: 50, y: 50 });
    const [isDragging, setIsDragging] = useState(false);
    const [lastMousePos, setLastMousePos] = useState({ x: 0, y: 0 });
    const containerRef = useRef<HTMLDivElement>(null);
    
    // Full Screen State
    const [isFullScreen, setIsFullScreen] = useState(false);

    // Creation Modal State
    const [createModalConfig, setCreateModalConfig] = useState<{ 
        isOpen: boolean; 
        parentId: number; 
        parentTitle: string;
        parentType: string; // 'Product Backlog Item' | 'Task' (Week)
    } | null>(null);

    // Handle click outside for dropdown
    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setIsDropdownOpen(false);
            }
        }
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    // Filtered projects for dropdown
    const filteredFeatures = useMemo(() => {
        if (!projectSearch) return features;
        const lowerTerm = projectSearch.toLowerCase();
        return features.filter(f => 
            f.id.toString().includes(lowerTerm) || 
            f.fields['System.Title'].toLowerCase().includes(lowerTerm)
        );
    }, [features, projectSearch]);

    const handleProjectSelect = (id: number, title: string) => {
        setSelectedFeatureId(id);
        setProjectSearch(`#${id} - ${title}`);
        setIsDropdownOpen(false);
        // Reset collapse state when switching root features
        setCollapsedIds(new Set());
    };

    // Data Loading Logic (separated for reuse)
    const loadData = async () => {
        if (!selectedFeatureId) return;
        setLoading(true);
        setError(null);
        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            const { items, links } = await getWorkItemHierarchy(pat, orgUrl, projectName, selectedFeatureId);
            
            const map = new Map<number, WorkItem>();
            items.forEach(i => map.set(i.id, i));
            setItemsMap(map);
            setLinks(links);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Error cargando la jerarquía");
        } finally {
            setLoading(false);
        }
    };

    // Initial Load
    useEffect(() => {
        loadData();
    }, [selectedFeatureId, pat, orgName, projectName]);

    // Expand/Collapse Helpers
    const toggleNode = (id: number) => {
        setCollapsedIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) {
                next.delete(id);
            } else {
                next.add(id);
            }
            return next;
        });
    };

    const expandAll = () => {
        setCollapsedIds(new Set());
    };

    const focusActive = () => {
        const newCollapsed = new Set<number>();
        itemsMap.forEach((item) => {
            // If the item is completed, collapse it to hide its children (if any)
            const state = item.fields['System.State'].toLowerCase();
            if (COMPLETED_STATES.includes(state)) {
                newCollapsed.add(item.id);
            }
        });
        setCollapsedIds(newCollapsed);
    };

    const handleCenterRoot = () => {
        if (!rootNode || !containerRef.current) return;

        const container = containerRef.current.getBoundingClientRect();
        const targetScale = 0.8;
        
        const centerX = (container.width / 2) - ((rootNode.width * targetScale) / 2) - (rootNode.x * targetScale);
        const centerY = (container.height / 2) - ((rootNode.height * targetScale) / 2) - (rootNode.y * targetScale);

        setScale(targetScale);
        setTranslate({ x: centerX, y: centerY });
    };

    const handleNodeCreateClick = (parentId: number, parentTitle: string, parentType: string) => {
        setCreateModalConfig({
            isOpen: true,
            parentId,
            parentTitle,
            parentType
        });
    };

    const handleCreateSuccess = () => {
        setCreateModalConfig(null);
        loadData(); // Refresh tree data but keep position state
    };

    // Build Tree & Calculate Recursively
    useEffect(() => {
        if (!selectedFeatureId || itemsMap.size === 0) {
            setRootNode(null);
            return;
        }

        // Helper to determine logical node type based on hierarchy
        const determineNodeType = (item: WorkItem, parentItem?: WorkItem): TreeNode['nodeType'] => {
            const rawType = item.fields['System.WorkItemType'];
            if (rawType === 'Feature') return 'Feature';
            if (rawType === 'Product Backlog Item') return 'PBI';
            if (rawType === 'Bug') return 'Bug';
            
            if (rawType === 'Task') {
                // Logic: If parent is PBI, this Task is a "Week".
                // If parent is Task (Week), this Task is a "Real Task".
                if (parentItem && parentItem.fields['System.WorkItemType'] === 'Product Backlog Item') {
                    return 'Week';
                }
                return 'Task'; // Level 3 Task
            }
            return 'Other';
        };

        // Recursive function to calculate totals and build structure
        const buildStructure = (parentId: number, parentItem?: WorkItem): TreeNode | null => {
            const item = itemsMap.get(parentId);
            if (!item) return null;

            const nodeType = determineNodeType(item, parentItem);

            let childLinks = links.filter(l => l.sourceId === parentId);
            
            let selfInvestedLineas = 0;
            const visibleChildIds: number[] = [];

            // 1. Process direct children
            childLinks.forEach(link => {
                const childItem = itemsMap.get(link.targetId);
                if (childItem) {
                    const type = childItem.fields['System.WorkItemType'].toLowerCase().trim();
                    // Check for Linea variations (with or without accent)
                    if (type === 'linea' || type === 'línea') {
                        selfInvestedLineas += (childItem.fields['Custom.Horas'] as number) || 0;
                    } else {
                        visibleChildIds.push(link.targetId);
                    }
                }
            });

            visibleChildIds.sort((a, b) => a - b);

            // 2. Recursion
            const children = visibleChildIds
                .map(id => buildStructure(id, item))
                .filter((n): n is TreeNode => n !== null);

            // 3. Calculate Hours
            let selfEstimated = (item.fields['Custom.Horasestimadasdetarea'] as number) || 0;
            if (item.fields['System.WorkItemType'] === 'Task') {
                if (!selfEstimated) {
                    selfEstimated = (item.fields['Microsoft.VSTS.Scheduling.OriginalEstimate'] as number) || 0;
                }
            } else {
                selfEstimated = 0; 
            }

            const childrenEstimatedSum = children.reduce((sum, child) => sum + child.totalEstimated, 0);
            const childrenInvestedSum = children.reduce((sum, child) => sum + child.totalInvested, 0);

            const totalEstimated = selfEstimated + childrenEstimatedSum;
            const totalInvested = selfInvestedLineas + childrenInvestedSum;
            
            const isCollapsed = collapsedIds.has(parentId);

            return {
                id: parentId,
                item,
                children,
                x: 0, 
                y: 0,
                width: NODE_WIDTH,
                height: NODE_HEIGHT,
                collapsed: isCollapsed,
                hasHiddenChildren: children.length > 0,
                totalEstimated,
                totalInvested,
                nodeType
            };
        };

        const root = buildStructure(selectedFeatureId);
        
        if (root) {
            let currentY = 0;

            // Layout calculation that respects 'collapsed' state
            const layoutNode = (node: TreeNode, depth: number) => {
                node.x = depth * (NODE_WIDTH + HORIZONTAL_SPACING);

                // If collapsed, we ignore children for layout purposes
                if (node.collapsed || node.children.length === 0) {
                    node.y = currentY;
                    currentY += NODE_HEIGHT + VERTICAL_SPACING;
                } else {
                    node.children.forEach(child => layoutNode(child, depth + 1));
                    const firstChild = node.children[0];
                    const lastChild = node.children[node.children.length - 1];
                    node.y = (firstChild.y + lastChild.y) / 2;
                }
            };

            layoutNode(root, 0);
            setRootNode(root);
        }

    }, [itemsMap, links, selectedFeatureId, collapsedIds]);


    // --- Zoom Logic (Mouse Point Centered) ---
    const handleWheel = (e: React.WheelEvent) => {
        if (!containerRef.current) return;
        e.preventDefault(); 

        const rect = containerRef.current.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;

        const worldX = (mouseX - translate.x) / scale;
        const worldY = (mouseY - translate.y) / scale;

        const zoomFactor = 0.1;
        const delta = e.deltaY < 0 ? zoomFactor : -zoomFactor;
        const newScale = Math.min(Math.max(0.1, scale + delta), 3);

        const newTranslateX = mouseX - worldX * newScale;
        const newTranslateY = mouseY - worldY * newScale;

        setScale(newScale);
        setTranslate({ x: newTranslateX, y: newTranslateY });
    };

    const handleMouseDown = (e: React.MouseEvent) => {
        if ((e.target as HTMLElement).closest('.tree-node')) return;
        setIsDragging(true);
        setLastMousePos({ x: e.clientX, y: e.clientY });
    };

    const handleMouseMove = (e: React.MouseEvent) => {
        if (!isDragging) return;
        const dx = e.clientX - lastMousePos.x;
        const dy = e.clientY - lastMousePos.y;
        setTranslate(prev => ({ x: prev.x + dx, y: prev.y + dy }));
        setLastMousePos({ x: e.clientX, y: e.clientY });
    };

    const handleMouseUp = () => {
        setIsDragging(false);
    };
    
    const handleZoomIn = () => {
        if (!containerRef.current) return;
        const rect = containerRef.current.getBoundingClientRect();
        const centerX = rect.width / 2;
        const centerY = rect.height / 2;

        const worldX = (centerX - translate.x) / scale;
        const worldY = (centerY - translate.y) / scale;
        
        const newScale = Math.min(scale + 0.2, 3);
        
        setTranslate({
            x: centerX - worldX * newScale,
            y: centerY - worldY * newScale
        });
        setScale(newScale);
    };

    const handleZoomOut = () => {
        if (!containerRef.current) return;
        const rect = containerRef.current.getBoundingClientRect();
        const centerX = rect.width / 2;
        const centerY = rect.height / 2;

        const worldX = (centerX - translate.x) / scale;
        const worldY = (centerY - translate.y) / scale;
        
        const newScale = Math.max(scale - 0.2, 0.1);

        setTranslate({
            x: centerX - worldX * newScale,
            y: centerY - worldY * newScale
        });
        setScale(newScale);
    };
    
    const toggleFullScreen = () => {
        setIsFullScreen(!isFullScreen);
    };

    // --- Render ---

    const getNodeStyle = (type: TreeNode['nodeType']) => {
        switch (type) {
            case 'Feature': return 'border-violet-500 bg-violet-50 dark:bg-violet-900/20';
            case 'PBI': return 'border-blue-500 bg-blue-50 dark:bg-blue-900/20';
            case 'Week': return 'border-indigo-500 bg-indigo-50 dark:bg-indigo-900/20'; // Week Color (New)
            case 'Task': return 'border-yellow-500 bg-yellow-50 dark:bg-yellow-900/20'; // Real Task Color (New)
            case 'Bug': return 'border-red-500 bg-red-50 dark:bg-red-900/20';
            default: return 'border-gray-400 bg-gray-50 dark:bg-gray-800';
        }
    };
    
    const getDisplayLabel = (type: TreeNode['nodeType']) => {
        switch (type) {
            case 'PBI': return 'PROYECTO';
            case 'Week': return 'SEMANA';
            case 'Task': return 'TAREA';
            default: return type;
        }
    };

    const getWorkItemStateChipColor = (state: string) => {
        const s = state.toLowerCase();
        if (s.includes('ko') || s.includes('cerrado') || s.includes('pausado') || s.includes('descartado') || s.includes('removed')) {
             return 'bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200 border-red-300';
        }
        if (s.includes('diseño') || s.includes('arquitectura')) {
             return 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200 border-blue-300';
        }
        if (s.includes('qa') || s.includes('testing') || s.includes('validación')) {
             return 'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200 border-purple-300';
        }
        if (s.includes('implementación') || s.includes('marcha') || s.includes('armado') || s.includes('active') || s.includes('doing')) {
             return 'bg-orange-100 text-orange-800 dark:bg-orange-900/50 dark:text-orange-200 border-orange-300';
        }
        if (s.includes('aprobación') || s.includes('soporte') || s.includes('entrega') || s.includes('done') || s.includes('resolved')) {
             return 'bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-200 border-green-300';
        }
        return 'bg-gray-200 text-gray-800 dark:bg-gray-700 dark:text-gray-200 border-gray-300';
    };

    const renderTree = (node: TreeNode) => {
        const nodes: React.ReactNode[] = [];
        const edges: React.ReactNode[] = [];

        const traverse = (n: TreeNode) => {
            const itemUrl = `https://dev.azure.com/${encodeURIComponent(orgName)}/${encodeURIComponent(projectName)}/_workitems/edit/${n.id}`;
            const displayEstimated = n.totalEstimated;
            const displayInvested = n.totalInvested;
            
            const projectedHours = (n.item.fields['Custom.HorasPropuesta'] as number) || 0;
            
            // Logic for Creation:
            // Allow on Feature, PBI, and Week (Week -> Task).
            // Block on Real Task.
            const canCreateChildren = n.nodeType === 'Feature' || n.nodeType === 'PBI' || n.nodeType === 'Week';

            nodes.push(
                <div
                    key={n.id}
                    className={`tree-node absolute p-3 rounded-lg shadow-lg border-l-4 transition-shadow duration-200 cursor-pointer hover:shadow-xl group hover:-translate-y-1 flex flex-col ${getNodeStyle(n.nodeType)}`}
                    style={{
                        left: n.x,
                        top: n.y,
                        width: n.width,
                        height: n.height,
                        zIndex: 10 
                    }}
                    onClick={(e) => {
                         e.stopPropagation();
                         onNavigateToItem(n.item);
                    }}
                >
                    <div className="flex justify-between items-start mb-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider opacity-70 text-gray-600 dark:text-gray-300 truncate max-w-[120px]">
                            {getDisplayLabel(n.nodeType)}
                        </span>
                        
                        <div className="flex items-center gap-1 -mt-1 -mr-1">
                            {canCreateChildren && (
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        // Pass PBI type to modal if it's PBI node so modal knows it creates a Week (Task)
                                        // Pass Task type if it's a Week node so modal knows it creates a Real Task
                                        handleNodeCreateClick(n.id, n.item.fields['System.Title'], n.item.fields['System.WorkItemType']);
                                    }}
                                    className="text-green-600 hover:text-green-800 p-1 z-20 bg-white dark:bg-gray-800 rounded-full shadow-sm border border-green-200 dark:border-green-900"
                                    title={n.nodeType === 'PBI' ? "Crear Semana" : "Crear Tarea"}
                                >
                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                    </svg>
                                </button>
                            )}
                            
                            {/* Collapse/Expand Toggle */}
                            {n.hasHiddenChildren && (
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        toggleNode(n.id);
                                    }}
                                    className="text-gray-500 hover:text-brand-primary p-1 z-20 bg-white dark:bg-gray-800 rounded-full shadow-sm border border-gray-200 dark:border-gray-600"
                                    title={n.collapsed ? "Expandir" : "Contraer"}
                                >
                                    {n.collapsed ? (
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                                        </svg>
                                    ) : (
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18 12H6" />
                                        </svg>
                                    )}
                                </button>
                            )}
                            <a 
                                href={itemUrl} 
                                target="_blank" 
                                rel="noopener noreferrer"
                                className="text-brand-primary hover:text-brand-secondary p-1 z-20 bg-white dark:bg-gray-800 rounded-full shadow-sm"
                                onClick={(e) => e.stopPropagation()}
                                title="Ir al Work Item en Azure DevOps"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                                </svg>
                            </a>
                        </div>
                    </div>

                    <div className="flex flex-wrap gap-2 mb-2">
                         <span className={`text-[10px] font-bold px-2 py-0.5 rounded border shadow-sm ${getWorkItemStateChipColor(n.item.fields['System.State'])}`}>
                            {n.item.fields['System.State']}
                        </span>
                         <span className="font-mono text-xs opacity-60 text-gray-600 dark:text-gray-400 self-center">#{n.id}</span>
                    </div>

                    <div className="font-semibold text-sm line-clamp-2 text-gray-800 dark:text-gray-100 leading-snug mb-2" title={n.item.fields['System.Title']}>
                        {n.item.fields['System.Title']}
                    </div>

                    {/* Hours Display Logic */}
                    {(n.nodeType === 'Feature' || n.nodeType === 'PBI') ? (
                        <div className="grid grid-cols-3 gap-1 mb-2 mt-auto bg-white/50 dark:bg-black/20 p-1 rounded text-center">
                             <div className="flex flex-col">
                                <span className="text-[9px] uppercase text-gray-500 font-bold">Proy.</span>
                                <span className="text-xs font-bold text-purple-700 dark:text-purple-300">{projectedHours}h</span>
                            </div>
                            <div className="flex flex-col border-l border-gray-300 dark:border-gray-600">
                                <span className="text-[9px] uppercase text-gray-500 font-bold">Est.</span>
                                <span className="text-xs font-bold text-amber-700 dark:text-amber-300">{displayEstimated}h</span>
                            </div>
                            <div className="flex flex-col border-l border-gray-300 dark:border-gray-600">
                                <span className="text-[9px] uppercase text-gray-500 font-bold">Inv.</span>
                                <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300">{displayInvested}h</span>
                            </div>
                        </div>
                    ) : (
                        /* Week / Task view */
                        <div className="grid grid-cols-2 gap-1 mb-2 mt-auto bg-white/50 dark:bg-black/20 p-1 rounded text-center">
                             <div className="flex flex-col">
                                <span className="text-[9px] uppercase text-gray-500 font-bold">Est.</span>
                                <span className="text-xs font-bold text-amber-700 dark:text-amber-300">{displayEstimated}h</span>
                            </div>
                            <div className="flex flex-col border-l border-gray-300 dark:border-gray-600">
                                <span className="text-[9px] uppercase text-gray-500 font-bold">Inv.</span>
                                <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300">{displayInvested}h</span>
                            </div>
                        </div>
                    )}
                    
                    {(n.nodeType === 'Week' || n.nodeType === 'Task') && <div className="flex-grow"></div>}

                    <div className="pt-2 border-t border-gray-200 dark:border-gray-700/50 flex items-center w-full mt-auto">
                        {n.item.fields['System.AssignedTo']?.displayName ? (
                            <div className="flex items-center w-full bg-gray-100 dark:bg-gray-700/50 rounded-full p-0.5 pr-2 overflow-hidden">
                                <div className="w-5 h-5 rounded-full bg-gradient-to-br from-brand-primary to-brand-secondary text-white flex flex-shrink-0 items-center justify-center text-xs font-bold shadow-sm" title={n.item.fields['System.AssignedTo'].displayName}>
                                    {n.item.fields['System.AssignedTo'].displayName.charAt(0)}
                                </div>
                                <span className="ml-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 truncate w-full" title={n.item.fields['System.AssignedTo'].displayName}>
                                    {n.item.fields['System.AssignedTo'].displayName}
                                </span>
                            </div>
                        ) : (
                            <div className="flex items-center opacity-50 w-full">
                                    <div className="w-5 h-5 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center text-xs text-gray-500">?</div>
                                    <span className="ml-1.5 text-xs text-gray-400">Sin asignar</span>
                            </div>
                        )}
                    </div>
                    
                    {/* Collapsed Indicator Circle */}
                    {n.collapsed && (
                         <div className="absolute -right-3 top-1/2 transform -translate-y-1/2 w-6 h-6 bg-gray-400 dark:bg-gray-600 rounded-full flex items-center justify-center shadow-md z-30 border-2 border-white dark:border-gray-800">
                            <span className="text-white text-xs font-bold">+</span>
                        </div>
                    )}
                </div>
            );

            // Stop recursion if collapsed
            if (!n.collapsed) {
                n.children.forEach(child => {
                    const startX = n.x + n.width;
                    const startY = n.y + n.height / 2;
                    const endX = child.x;
                    const endY = child.y + child.height / 2;

                    const c1x = startX + (endX - startX) / 2;
                    const c1y = startY;
                    const c2x = startX + (endX - startX) / 2;
                    const c2y = endY;

                    const pathData = `M ${startX} ${startY} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${endX} ${endY}`;

                    edges.push(
                        <path
                            key={`${n.id}-${child.id}`}
                            d={pathData}
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            className="text-gray-300 dark:text-gray-600 transition-colors duration-300"
                        />
                    );

                    traverse(child);
                });
            }
        };

        traverse(node);
        return { nodes, edges };
    };

    const treeElements = rootNode ? renderTree(rootNode) : { nodes: [], edges: [] };

    return (
        <div className={`animate-fade-in flex flex-col ${isFullScreen ? 'fixed inset-0 z-50 bg-light-bg dark:bg-dark-bg h-screen w-screen' : 'h-[calc(100vh-180px)]'}`}>
            <div className={`flex flex-col sm:flex-row items-center justify-between gap-4 p-4 bg-light-card dark:bg-dark-card shadow-sm ${!isFullScreen ? 'rounded-lg' : ''} mb-4 z-10 border-b border-gray-200 dark:border-gray-700`}>
                <div className="w-full sm:w-1/3 relative" ref={dropdownRef}>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                        Buscar y Seleccionar Proyecto
                    </label>
                    <div className="relative">
                        <input
                            type="text"
                            placeholder="Buscar por ID o Título..."
                            value={projectSearch}
                            onChange={(e) => {
                                setProjectSearch(e.target.value);
                                setIsDropdownOpen(true);
                            }}
                            onFocus={() => setIsDropdownOpen(true)}
                            className="w-full pl-10 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-1 focus:ring-brand-primary"
                        />
                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                            <svg className="h-5 w-5 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                            </svg>
                        </div>
                    </div>
                     {isDropdownOpen && (
                        <ul className="absolute z-50 w-full mt-1 bg-light-card dark:bg-dark-card border border-gray-300 dark:border-gray-600 rounded-md shadow-lg max-h-60 overflow-y-auto">
                            {filteredFeatures.length > 0 ? (
                                filteredFeatures.map(f => (
                                    <li
                                        key={f.id}
                                        onClick={() => handleProjectSelect(f.id, f.fields['System.Title'])}
                                        className="px-3 py-2 hover:bg-brand-primary hover:text-white cursor-pointer text-sm border-b border-gray-100 dark:border-gray-700 last:border-0"
                                    >
                                        <span className="font-bold">#{f.id}</span> - {f.fields['System.Title']}
                                    </li>
                                ))
                            ) : (
                                <li className="px-3 py-2 text-gray-500 text-sm">No se encontraron proyectos.</li>
                            )}
                        </ul>
                    )}
                </div>
                
                <div className="flex flex-wrap items-center gap-2 justify-end">
                    {/* Focus Controls */}
                    <div className="flex items-center gap-1 bg-gray-100 dark:bg-gray-700 p-1 rounded-lg shadow-inner mr-2">
                        <button
                            onClick={expandAll}
                            className="px-3 py-1.5 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-white dark:hover:bg-gray-600 rounded transition shadow-sm"
                        >
                            Expandir Todo
                        </button>
                        <button
                            onClick={focusActive}
                            className="px-3 py-1.5 text-xs font-semibold text-brand-primary hover:bg-white dark:hover:bg-gray-600 rounded transition shadow-sm flex items-center gap-1"
                            title="Contraer elementos finalizados"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                            </svg>
                            Enfocar Activos
                        </button>
                    </div>

                    <div className="flex items-center gap-1 bg-gray-100 dark:bg-gray-700 p-1 rounded-lg shadow-inner">
                        <button 
                            onClick={handleZoomOut}
                            className="p-2 text-gray-600 dark:text-gray-300 hover:bg-white dark:hover:bg-gray-600 rounded transition shadow-sm"
                            title="Alejar"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M5 10a1 1 0 011-1h8a1 1 0 110 2H6a1 1 0 01-1-1z" clipRule="evenodd" />
                            </svg>
                        </button>
                        
                         <button 
                            onClick={handleZoomIn}
                            className="p-2 text-gray-600 dark:text-gray-300 hover:bg-white dark:hover:bg-gray-600 rounded transition shadow-sm"
                            title="Acercar"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M10 5a1 1 0 011 1v3h3a1 1 0 110 2h-3v3a1 1 0 11-2 0v-3H6a1 1 0 110-2h3V6a1 1 0 011-1z" clipRule="evenodd" />
                            </svg>
                        </button>

                        <div className="w-px h-5 bg-gray-300 dark:bg-gray-600 mx-1"></div>

                        <button 
                            onClick={handleCenterRoot}
                            className="p-2 text-brand-primary hover:bg-white dark:hover:bg-gray-600 rounded transition shadow-sm"
                            title="Centrar en Padre"
                        >
                             <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                            </svg>
                        </button>

                        <div className="w-px h-5 bg-gray-300 dark:bg-gray-600 mx-1"></div>

                         <button 
                            onClick={toggleFullScreen}
                            className="p-2 text-gray-600 dark:text-gray-300 hover:bg-white dark:hover:bg-gray-600 rounded transition shadow-sm"
                            title={isFullScreen ? "Salir de Pantalla Completa" : "Pantalla Completa"}
                        >
                            {isFullScreen ? (
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                </svg>
                            ) : (
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />
                                </svg>
                            )}
                        </button>
                    </div>
                </div>
            </div>

            <div 
                ref={containerRef}
                className="flex-1 relative overflow-hidden bg-gray-50 dark:bg-[#1a1a1a] rounded-lg border border-gray-200 dark:border-gray-700 cursor-grab active:cursor-grabbing shadow-inner w-full"
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
                onWheel={handleWheel}
            >
                {/* Background Grid Pattern */}
                <div 
                    className="absolute inset-0 pointer-events-none opacity-10 dark:opacity-20"
                    style={{
                        backgroundImage: `radial-gradient(circle, #888 1px, transparent 1px)`,
                        backgroundSize: `${25 * scale}px ${25 * scale}px`,
                        backgroundPosition: `${translate.x}px ${translate.y}px`
                    }}
                />

                {loading && (
                    <div className="absolute inset-0 flex items-center justify-center z-50 bg-white/60 dark:bg-black/60 backdrop-blur-sm transition-opacity">
                        <div className="flex flex-col items-center p-6 bg-light-card dark:bg-dark-card rounded-xl shadow-2xl border border-gray-200 dark:border-gray-700">
                            <svg className="animate-spin h-10 w-10 text-brand-primary mb-3" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                            </svg>
                            <span className="font-semibold text-gray-800 dark:text-gray-200">Explorando Nodos...</span>
                        </div>
                    </div>
                )}

                {!loading && !rootNode && !error && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-400 pointer-events-none">
                        <svg className="w-16 h-16 mb-4 opacity-20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" /></svg>
                        <p className="text-lg font-medium">Selecciona un Proyecto para visualizar su flujo</p>
                    </div>
                )}

                {!loading && error && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-red-500 pointer-events-none p-4 text-center">
                        <svg className="w-12 h-12 mb-2 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                        <p className="font-bold">{error}</p>
                    </div>
                )}

                {/* Canvas Content */}
                <div 
                    className={`${!isDragging ? 'transition-transform duration-100 ease-out' : ''}`}
                    style={{
                        transform: `translate(${translate.x}px, ${translate.y}px) scale(${scale})`,
                        transformOrigin: '0 0',
                        width: '100%',
                        height: '100%',
                        position: 'absolute',
                        willChange: 'transform'
                    }}
                >
                    <svg className="absolute overflow-visible pointer-events-none" style={{ width: '1px', height: '1px', zIndex: 0 }}>
                        {treeElements.edges}
                    </svg>
                    <div className="absolute top-0 left-0 w-full h-full z-10">
                        {treeElements.nodes}
                    </div>
                </div>
            </div>

            {/* Internal Creation Modal for Contextual Actions */}
            {createModalConfig && (
                <CreateChildModal
                    parentItem={{
                        id: createModalConfig.parentId,
                        title: createModalConfig.parentTitle,
                        type: createModalConfig.parentType
                    }}
                    currentUserDisplayName="" // Let modal handle default
                    pat={pat}
                    orgName={orgName}
                    projectName={projectName}
                    onSuccess={handleCreateSuccess}
                    onCancel={() => setCreateModalConfig(null)}
                    // If parent is PBI, we are creating a Week (technically a Task)
                    // If parent is Feature, we are creating PBI.
                    isRootPbi={createModalConfig.parentType === 'Feature'}
                    forceChildType={createModalConfig.parentType === 'Product Backlog Item' ? 'Task' : undefined}
                />
            )}
        </div>
    );
};
