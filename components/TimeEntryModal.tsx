
import React, { useState, useEffect } from 'react';
import { createLineaWorkItem, getWorkItemDetails } from '../services/azureDevopsService';
import { WorkItem } from '../types';

interface TimeEntryModalProps {
    task: WorkItem;
    pat: string;
    orgName: string;
    projectName: string;
    onSuccess: () => void;
    onCancel: () => void;
}

const getTodayGmt3 = (): string => {
    const now = new Date();
    const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
    const gmt3 = new Date(utc + (3600000 * -3));
    return gmt3.toISOString().split('T')[0];
};

export const TimeEntryModal: React.FC<TimeEntryModalProps> = ({ task, pat, orgName, projectName, onSuccess, onCancel }) => {
    const [hours, setHours] = useState<number | ''>('');
    const [date, setDate] = useState<string>(getTodayGmt3());
    const [description, setDescription] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    
    // Client logic
    const [client, setClient] = useState(task.fields['Custom.Cliente'] || '');
    const [isLoadingClient, setIsLoadingClient] = useState(false);

    // Fetch Client from hierarchy if missing
    useEffect(() => {
        if (client) return; // Client already present

        const findClientInHierarchy = async () => {
            const parentId = task.fields['System.Parent'];
            if (!parentId) return;

            setIsLoadingClient(true);
            try {
                const orgUrl = `https://dev.azure.com/${orgName}`;
                
                // 1. Fetch Parent (Week)
                const [parent] = await getWorkItemDetails(pat, orgUrl, [parentId], ['Custom.Cliente', 'System.Parent']);
                
                if (parent && parent.fields['Custom.Cliente']) {
                    setClient(parent.fields['Custom.Cliente']);
                } else if (parent && parent.fields['System.Parent']) {
                    // 2. Fetch Grandparent (PBI)
                    const [grandparent] = await getWorkItemDetails(pat, orgUrl, [parent.fields['System.Parent']], ['Custom.Cliente']);
                    if (grandparent && grandparent.fields['Custom.Cliente']) {
                        setClient(grandparent.fields['Custom.Cliente']);
                    }
                }
            } catch (e) {
                console.warn("Could not fetch hierarchy for client autofill", e);
            } finally {
                setIsLoadingClient(false);
            }
        };

        findClientInHierarchy();
    }, [task, client, pat, orgName]);


    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!hours || !description || !date || !client) {
            setError("Completa todos los campos, incluyendo el Cliente.");
            return;
        }

        setIsSubmitting(true);
        setError(null);

        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            await createLineaWorkItem(
                pat,
                orgUrl,
                projectName,
                task.id,
                date,
                Number(hours),
                description,
                client
            );
            onSuccess();
        } catch (err) {
            setError(err instanceof Error ? err.message : "Error al cargar horas.");
            setIsSubmitting(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black/70 z-[60] flex items-center justify-center p-4 animate-fade-in">
            <div className="bg-light-card dark:bg-dark-card rounded-lg shadow-xl w-full max-w-md p-6">
                <h2 className="text-xl font-bold text-brand-primary mb-1">Cargar Horas para Finalizar</h2>
                <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">Tarea: #{task.id} - {task.fields['System.Title']}</p>
                
                {error && (
                    <div className="mb-4 p-2 bg-red-100 text-red-700 rounded text-sm">{error}</div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Horas</label>
                        <input
                            type="number"
                            min="0.1"
                            step="0.1"
                            autoFocus
                            value={hours}
                            onChange={e => setHours(e.target.value === '' ? '' : Number(e.target.value))}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-2 focus:ring-brand-primary"
                        />
                    </div>
                    <div>
                         <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Fecha</label>
                         <input
                            type="date"
                            value={date}
                            onChange={e => setDate(e.target.value)}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-2 focus:ring-brand-primary"
                        />
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Descripción</label>
                        <textarea
                            rows={2}
                            value={description}
                            onChange={e => setDescription(e.target.value)}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-2 focus:ring-brand-primary"
                        />
                    </div>
                    
                    {/* Hidden or Read-Only Client Field to show user what is happening */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                            Cliente 
                            {isLoadingClient && <span className="text-xs text-gray-500 ml-2">(Buscando en jerarquía...)</span>}
                        </label>
                        <input
                            type="text"
                            value={client}
                            onChange={e => setClient(e.target.value)}
                            placeholder={isLoadingClient ? "Cargando..." : "Ingresar Cliente"}
                            className={`w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-2 focus:ring-brand-primary ${!client ? 'border-red-300' : ''}`}
                        />
                        {!client && !isLoadingClient && (
                             <p className="text-xs text-red-500 mt-1">El cliente es obligatorio. No se encontró en la tarea padre.</p>
                        )}
                    </div>
                    
                    <div className="flex justify-end gap-2 mt-6">
                        <button 
                            type="button"
                            onClick={onCancel}
                            disabled={isSubmitting}
                            className="px-4 py-2 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded transition-colors"
                        >
                            Cancelar
                        </button>
                        <button 
                            type="submit"
                            disabled={isSubmitting || !client}
                            className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded font-bold transition-colors flex items-center disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {isSubmitting ? 'Guardando...' : 'Guardar y Finalizar'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
};
